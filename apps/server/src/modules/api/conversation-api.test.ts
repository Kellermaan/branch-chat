import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { AuthService } from '../auth/service.js';
import { ContextService } from '../context/service.js';
import { ConversationService } from '../conversation/service.js';
import { loadConfig } from '../infra/config.js';
import { MemoryEmailSender } from '../infra/email.js';
import type { ChatCompletionRequest, ModelClient } from '../model-catalog/client.js';
import { ModelCatalogService } from '../model-catalog/service.js';
import { ModelConfigService } from '../model-config/service.js';
import { GenerationJobManager } from '../jobs/service.js';
import { createInMemoryDatabase } from '../persistence/db.js';
import { ThreadService } from '../threads/service.js';
import { createApp } from './app.js';

async function waitFor(predicate: () => boolean, timeoutMs = 1500): Promise<void> {
  const startedAt = Date.now();
  while (!predicate()) {
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error('Timed out waiting for asynchronous state');
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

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
  let modelMode: 'pending' | 'complete' = 'complete';
  const modelClient: ModelClient = {
    async complete(request: ChatCompletionRequest) {
      if (modelMode === 'pending') {
        request.onToken?.('partial ');
        return new Promise((_resolve, reject) => {
          request.signal?.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
        });
      }
      request.onToken?.('Complete answer');
      return { content: 'Complete answer', promptTokens: 12, completionTokens: 4 };
    },
    async testConnection() {
      return undefined;
    }
  };
  const modelConfig = new ModelConfigService(db, config, auth, modelCatalog, modelClient);
  const threads = new ThreadService(db);
  const context = new ContextService(db, modelCatalog);
  const jobs = new GenerationJobManager(db, modelClient, {
    hooks: {
      onRootCompleted: (threadId, question) => threads.renameDefaultTitleIfNeeded(threadId, question)
    }
  });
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
    emailSender
  });
  return {
    app,
    auth,
    modelCatalog,
    threads,
    jobs,
    conversation,
    setModelMode(mode: 'pending' | 'complete') {
      modelMode = mode;
    }
  };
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

async function createSystemModel(auth: AuthService, modelCatalog: ModelCatalogService) {
  const admin = await auth.bootstrapAdmin('admin@example.com', 'admin-password-123');
  return modelCatalog.createAdminModel(admin.id, {
    name: 'System Model',
    baseUrl: 'http://127.0.0.1:11434/v1',
    providerModel: 'system-model',
    contextWindow: 32000,
    maxOutput: 4096,
    apiKey: 'sk-system-secret',
    currentPassword: 'admin-password-123',
    source: 'system'
  });
}

describe('conversation API', () => {
  it('creates, stops, retries, renames, previews deletion, and deletes node subtrees', async () => {
    const { app, auth, modelCatalog, threads, setModelMode } = createTestApp();
    const model = await createSystemModel(auth, modelCatalog);
    await registerVerified(auth, 'usera@example.com');
    const a = await loginAgent(app, 'usera@example.com');
    const thread = threads.createThread(a.user.id, {});
    const modelRef = { id: model.modelId, source: 'system' as const };

    setModelMode('pending');
    const root = await a.agent
      .post(`/api/threads/${thread.id}/nodes`)
      .set('X-CSRF-Token', a.csrfToken)
      .send({ question: 'Root question', model: modelRef });
    expect(root.status).toBe(201);
    const rootNodeId = root.body.node.id as string;

    await waitFor(
      () => (threads.getThread(a.user.id, thread.id).nodes[0]?.answer ?? '') === 'partial '
    );

    const locked = await a.agent
      .post(`/api/threads/${thread.id}/nodes`)
      .set('X-CSRF-Token', a.csrfToken)
      .send({ question: 'Blocked while generating', model: modelRef });
    expect(locked.status).toBe(409);
    expect(locked.body.error.code).toBe('THREAD_GENERATING');

    const stopped = await a.agent
      .post(`/api/threads/${thread.id}/nodes/${rootNodeId}/stop`)
      .set('X-CSRF-Token', a.csrfToken);
    expect(stopped.status).toBe(200);
    expect(stopped.body.node.status).toBe('stopped');
    expect(stopped.body.node.answer).toBe('partial ');

    setModelMode('complete');
    const retried = await a.agent
      .post(`/api/threads/${thread.id}/nodes/${rootNodeId}/retry`)
      .set('X-CSRF-Token', a.csrfToken)
      .send({ model: modelRef, version: stopped.body.node.version });
    expect(retried.status).toBe(200);
    await waitFor(() => threads.getThread(a.user.id, thread.id).nodes[0]?.status === 'completed');

    const renamed = await a.agent
      .patch(`/api/threads/${thread.id}/nodes/${rootNodeId}`)
      .set('X-CSRF-Token', a.csrfToken)
      .send({ title: 'Renamed root', version: threads.getThread(a.user.id, thread.id).nodes[0]!.version });
    expect(renamed.status).toBe(200);
    expect(renamed.body.node.title).toBe('Renamed root');
    expect(renamed.body.node.question).toBe('Root question');
    expect(renamed.body.node.answer).toBe('Complete answer');

    const child = await a.agent
      .post(`/api/threads/${thread.id}/nodes`)
      .set('X-CSRF-Token', a.csrfToken)
      .send({ parentId: rootNodeId, question: 'Child question', model: modelRef });
    expect(child.status).toBe(201);
    await waitFor(() => {
      const detail = threads.getThread(a.user.id, thread.id);
      return detail.nodes.length === 2 && detail.nodes.every((node) => node.status === 'completed');
    });

    const preview = await a.agent.get(`/api/threads/${thread.id}/nodes/${rootNodeId}/delete-preview`);
    expect(preview.status).toBe(200);
    expect(preview.body.preview.nodeCount).toBe(2);
    expect(preview.body.preview.descendantCount).toBe(1);

    const needsConfirm = await a.agent
      .delete(`/api/threads/${thread.id}/nodes/${rootNodeId}`)
      .set('X-CSRF-Token', a.csrfToken)
      .send({ version: renamed.body.node.version });
    expect(needsConfirm.status).toBe(409);
    expect(needsConfirm.body.error.code).toBe('SUBTREE_CONFIRMATION_REQUIRED');

    const deleted = await a.agent
      .delete(`/api/threads/${thread.id}/nodes/${rootNodeId}`)
      .set('X-CSRF-Token', a.csrfToken)
      .send({ version: renamed.body.node.version, confirmSubtree: true });
    expect(deleted.status).toBe(200);
    expect(deleted.body.deletedNodeCount).toBe(2);
    expect(threads.getThread(a.user.id, thread.id).nodes).toEqual([]);
  });

  it('creates multiple root nodes in one thread through the API', async () => {
    const { app, auth, modelCatalog, threads } = createTestApp();
    const model = await createSystemModel(auth, modelCatalog);
    await registerVerified(auth, 'multiroots@example.com');
    const a = await loginAgent(app, 'multiroots@example.com');
    const thread = threads.createThread(a.user.id, {});
    const modelRef = { id: model.modelId, source: 'system' as const };

    const first = await a.agent
      .post(`/api/threads/${thread.id}/nodes`)
      .set('X-CSRF-Token', a.csrfToken)
      .send({ parentId: null, question: 'First root question', model: modelRef });
    expect(first.status).toBe(201);
    expect(first.body.node.parentId).toBeNull();
    await waitFor(() => {
      const detail = threads.getThread(a.user.id, thread.id);
      return detail.nodes.find((node) => node.id === first.body.node.id)?.status === 'completed';
    });

    const second = await a.agent
      .post(`/api/threads/${thread.id}/nodes`)
      .set('X-CSRF-Token', a.csrfToken)
      .send({ parentId: null, question: 'Second root question', model: modelRef });
    expect(second.status).toBe(201);
    expect(second.body.node.parentId).toBeNull();

    await waitFor(() => {
      const detail = threads.getThread(a.user.id, thread.id);
      return detail.nodes.length === 2 && detail.nodes.every((node) => node.status === 'completed');
    });

    const detail = threads.getThread(a.user.id, thread.id);
    expect(detail.nodes.map((node) => node.parentId)).toEqual([null, null]);
    expect(detail.thread.title).toBe('First root question');
  });

  it('requires CSRF and rejects cross-account node mutations', async () => {
    const { app, auth, modelCatalog, threads } = createTestApp();
    const model = await createSystemModel(auth, modelCatalog);
    await registerVerified(auth, 'usera@example.com');
    await registerVerified(auth, 'userb@example.com');
    const a = await loginAgent(app, 'usera@example.com');
    const b = await loginAgent(app, 'userb@example.com');
    const thread = threads.createThread(a.user.id, {});
    const modelRef = { id: model.modelId, source: 'system' as const };

    const missingCsrf = await a.agent
      .post(`/api/threads/${thread.id}/nodes`)
      .send({ question: 'No token', model: modelRef });
    expect(missingCsrf.status).toBe(403);

    const denied = await b.agent
      .post(`/api/threads/${thread.id}/nodes`)
      .set('X-CSRF-Token', b.csrfToken)
      .send({ question: 'Cross account', model: modelRef });
    expect(denied.status).toBe(404);
    expect(denied.body.error.code).toBe('THREAD_NOT_FOUND');
  });
});
