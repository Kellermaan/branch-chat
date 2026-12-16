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
import { MergeService } from '../merge/service.js';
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
  let answerCounter = 0;
  const modelClient: ModelClient = {
    async complete() {
      answerCounter += 1;
      return { content: `Answer ${answerCounter}`, promptTokens: 20, completionTokens: 3 };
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
  const merge = new MergeService(modelCatalog, context, conversation);
  const app = createApp({
    db,
    config,
    auth,
    modelCatalog,
    modelConfig,
    threads,
    context,
    conversation,
    merge,
    emailSender
  });
  return { app, auth, modelCatalog, threads, jobs, conversation };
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

describe('merge API', () => {
  it('creates ordered merges, preserves source content, and confirms duplicate merges', async () => {
    const { app, auth, modelCatalog, threads, jobs, conversation } = createTestApp();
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
    const a = await loginAgent(app, 'usera@example.com');
    const thread = threads.createThread(a.user.id, {});
    const modelRef = { id: model.modelId, source: 'system' as const };

    const rootResult = conversation.createMessageNode(a.user.id, thread.id, {
      parentId: null,
      question: 'Root question',
      model: modelRef
    });
    await jobs.waitForJob(rootResult.job.id);
    const leftResult = conversation.createMessageNode(a.user.id, thread.id, {
      parentId: rootResult.node.id,
      question: 'Left branch',
      model: modelRef
    });
    await jobs.waitForJob(leftResult.job.id);
    const rightResult = conversation.createMessageNode(a.user.id, thread.id, {
      parentId: rootResult.node.id,
      question: 'Right branch',
      model: modelRef
    });
    await jobs.waitForJob(rightResult.job.id);
    const leftAnswerBeforeMerge = threads.getThread(a.user.id, thread.id).nodes.find(
      (node) => node.id === leftResult.node.id
    )?.answer;
    const rightAnswerBeforeMerge = threads.getThread(a.user.id, thread.id).nodes.find(
      (node) => node.id === rightResult.node.id
    )?.answer;

    const mergeResponse = await a.agent
      .post(`/api/threads/${thread.id}/merges`)
      .set('X-CSRF-Token', a.csrfToken)
      .send({
        sourceNodeIds: [rightResult.node.id, leftResult.node.id],
        question: 'Compare both branches',
        model: modelRef
      });
    expect(mergeResponse.status).toBe(201);
    expect(mergeResponse.body.node.kind).toBe('merge');
    expect(mergeResponse.body.node.sources.map((source: { nodeId: string }) => source.nodeId)).toEqual([
      rightResult.node.id,
      leftResult.node.id
    ]);
    await jobs.waitForJob(mergeResponse.body.job.id);

    const detail = threads.getThread(a.user.id, thread.id);
    expect(detail.nodes.find((node) => node.id === leftResult.node.id)?.answer).toBe(
      leftAnswerBeforeMerge
    );
    expect(detail.nodes.find((node) => node.id === rightResult.node.id)?.answer).toBe(
      rightAnswerBeforeMerge
    );
    expect(detail.nodes.find((node) => node.id === mergeResponse.body.node.id)?.status).toBe('completed');

    const duplicate = await a.agent
      .post(`/api/threads/${thread.id}/merges`)
      .set('X-CSRF-Token', a.csrfToken)
      .send({
        sourceNodeIds: [rightResult.node.id, leftResult.node.id],
        question: 'Compare both branches',
        model: modelRef
      });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('DUPLICATE_MERGE');
    expect(duplicate.body.error.details.existingNodeId).toBe(mergeResponse.body.node.id);

    const confirmed = await a.agent
      .post(`/api/threads/${thread.id}/merges`)
      .set('X-CSRF-Token', a.csrfToken)
      .send({
        sourceNodeIds: [rightResult.node.id, leftResult.node.id],
        question: 'Compare both branches',
        model: modelRef,
        allowDuplicate: true
      });
    expect(confirmed.status).toBe(201);
    await jobs.waitForJob(confirmed.body.job.id);
  });
});
