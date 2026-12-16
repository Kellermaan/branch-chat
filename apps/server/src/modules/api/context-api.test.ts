import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { AuthService } from '../auth/service.js';
import { ContextService } from '../context/service.js';
import { loadConfig } from '../infra/config.js';
import { MemoryEmailSender } from '../infra/email.js';
import type { ModelClient } from '../model-catalog/client.js';
import { ModelCatalogService } from '../model-catalog/service.js';
import { ModelConfigService } from '../model-config/service.js';
import { createInMemoryDatabase } from '../persistence/db.js';
import { ThreadService } from '../threads/service.js';
import { createApp } from './app.js';

const noopModelClient: ModelClient = {
  async complete() {
    throw new Error('Model calls are not used in context API tests');
  },
  async testConnection() {
    return undefined;
  }
};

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
  const modelConfig = new ModelConfigService(db, config, auth, modelCatalog, noopModelClient);
  const threads = new ThreadService(db);
  const context = new ContextService(db, modelCatalog);
  const app = createApp({
    db,
    config,
    auth,
    modelCatalog,
    modelConfig,
    threads,
    context,
    emailSender
  });
  return { app, auth, modelCatalog, threads };
}

async function registerVerified(auth: AuthService, email: string) {
  const registration = await auth.register({ email, password: 'password-12345' });
  return auth.verifyEmail(registration.verificationToken!);
}

async function loginAgent(app: ReturnType<typeof createTestApp>['app'], email: string) {
  const agent = request.agent(app);
  const response = await agent.post('/api/auth/login').send({ email, password: 'password-12345' });
  expect(response.status).toBe(200);
  return { agent, csrfToken: response.body.csrfToken as string, user: response.body.user };
}

describe('context API', () => {
  it('returns a root preview and enforces account-scoped thread access', async () => {
    const { app, auth, modelCatalog, threads } = createTestApp();
    const admin = await auth.bootstrapAdmin('admin@example.com', 'admin-password-123');
    const systemModel = await modelCatalog.createAdminModel(admin.id, {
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
    await registerVerified(auth, 'userb@example.com');
    const a = await loginAgent(app, 'usera@example.com');
    const b = await loginAgent(app, 'userb@example.com');
    const thread = threads.createThread(a.user.id, {});

    const preview = await a.agent
      .post(`/api/threads/${thread.id}/context/preview`)
      .send({
        question: 'What should we explore first?',
        model: { id: systemModel.modelId, source: 'system' }
      });
    expect(preview.status).toBe(200);
    expect(preview.body.preview.mode).toBe('root');
    expect(preview.body.preview.numberedNodes).toEqual([]);
    expect(preview.body.preview.promptText).toContain('What should we explore first?');
    expect(preview.body.preview.model.modelId).toBe(systemModel.modelId);

    const denied = await b.agent
      .post(`/api/threads/${thread.id}/context/preview`)
      .send({
        question: 'Private?',
        model: { id: systemModel.modelId, source: 'system' }
      });
    expect(denied.status).toBe(404);
    expect(denied.body.error.code).toBe('THREAD_NOT_FOUND');
  });
});
