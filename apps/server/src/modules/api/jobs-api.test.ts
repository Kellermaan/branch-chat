import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { AuthService } from '../auth/service.js';
import { ContextService } from '../context/service.js';
import { ConversationService } from '../conversation/service.js';
import { loadConfig } from '../infra/config.js';
import { MemoryEmailSender } from '../infra/email.js';
import type { ModelClient } from '../model-catalog/client.js';
import { ModelCatalogService } from '../model-catalog/service.js';
import { ModelConfigService } from '../model-config/service.js';
import { GenerationJobManager } from '../jobs/service.js';
import { createInMemoryDatabase } from '../persistence/db.js';
import { ThreadService } from '../threads/service.js';
import { createApp } from './app.js';

function createTestApp() {
  const db = createInMemoryDatabase();
  const emailSender = new MemoryEmailSender();
  const config = loadConfig({
    NODE_ENV: 'test',
    APP_ORIGIN: 'http://localhost:5173',
    ALLOW_DEV_EMAIL_PREVIEW: 'true',
    ALLOW_PRIVATE_MODEL_URLS: 'true',
    SESSION_COOKIE_SECURE: 'false'
  });
  const auth = new AuthService(db, config, emailSender);
  const modelCatalog = new ModelCatalogService(db, config, auth);
  const modelClient: ModelClient = {
    async complete(request) {
      request.onToken?.('streamed ');
      return { content: 'streamed answer', promptTokens: 10, completionTokens: 2 };
    },
    async testConnection() {
      return undefined;
    }
  };
  const modelConfig = new ModelConfigService(db, config, auth, modelCatalog, modelClient);
  const threads = new ThreadService(db);
  const context = new ContextService(db, modelCatalog);
  const jobs = new GenerationJobManager(db, modelClient);
  const conversation = new ConversationService(db, modelCatalog, context, jobs);
  const app = createApp({
    db,
    config,
    auth,
    modelCatalog,
    modelConfig,
    threads,
    context,
    conversation,
    jobs,
    emailSender
  });
  return { app, auth, modelCatalog, threads, conversation };
}

async function registerVerified(auth: AuthService, email: string) {
  const registration = await auth.register({ email, password: 'password-12345' });
  return auth.verifyEmail(registration.verificationToken!);
}

async function readUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  needle: string,
  timeoutMs = 2000
): Promise<string> {
  const decoder = new TextDecoder();
  let output = '';
  const startedAt = Date.now();
  while (!output.includes(needle)) {
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error(`Timed out waiting for SSE fragment: ${needle}`);
    }
    const result = await Promise.race([
      reader.read(),
      new Promise<never>((_resolve, reject) => {
        setTimeout(() => reject(new Error('SSE read timed out')), timeoutMs);
      })
    ]);
    if (result.done) {
      break;
    }
    output += decoder.decode(result.value, { stream: true });
  }
  return output;
}

describe('jobs API', () => {
  it('streams an initial snapshot and live generation events for the owning account', async () => {
    const { app, auth, modelCatalog, threads, conversation } = createTestApp();
    const admin = await auth.bootstrapAdmin('admin@example.com', 'admin-password-123');
    const model = await modelCatalog.createAdminModel(admin.id, {
      name: 'System Model',
      baseUrl: 'http://127.0.0.1:11434/v1',
      providerModel: 'system-model',
      contextWindow: 32000,
      maxOutput: 4096,
      apiKey: 'sk-system-secret',
      currentPassword: 'admin-password-123',
      source: 'system'
    });
    await registerVerified(auth, 'usera@example.com');
    const login = await auth.login({ email: 'usera@example.com', password: 'password-12345' });
    const thread = threads.createThread(login.user.id, {});

    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const port = (server.address() as AddressInfo).port;
    const controller = new AbortController();

    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/threads/${thread.id}/events`, {
        headers: { Cookie: `bc_session=${login.token}` },
        signal: controller.signal
      });
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/event-stream');
      const reader = response.body!.getReader();
      const initial = await readUntil(reader, 'event: snapshot');
      expect(initial).toContain('"thread"');
      expect(initial).toContain(thread.id);

      conversation.createMessageNode(login.user.id, thread.id, {
        parentId: null,
        question: 'Stream this answer',
        model: { id: model.modelId, source: 'system' }
      });
      const live = await readUntil(reader, 'event: job');
      expect(live).toContain('"status"');
      controller.abort();
      await reader.cancel().catch(() => undefined);
    } finally {
      controller.abort();
      server.close();
      await once(server, 'close');
    }
  });

  it('rejects SSE access to another account thread', async () => {
    const { app, auth, threads } = createTestApp();
    await registerVerified(auth, 'usera@example.com');
    await registerVerified(auth, 'userb@example.com');
    const a = await auth.login({ email: 'usera@example.com', password: 'password-12345' });
    const b = await auth.login({ email: 'userb@example.com', password: 'password-12345' });
    const thread = threads.createThread(a.user.id, {});
    const response = await request(app)
      .get(`/api/threads/${thread.id}/events`)
      .set('Cookie', `bc_session=${b.token}`);
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('THREAD_NOT_FOUND');
  });
});
