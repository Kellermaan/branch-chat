import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { AuthService } from '../auth/service.js';
import { ContextService } from '../context/service.js';
import { ConversationService } from '../conversation/service.js';
import { ExportService } from '../export/service.js';
import { loadConfig } from '../infra/config.js';
import { MemoryEmailSender } from '../infra/email.js';
import type { ModelClient } from '../model-catalog/client.js';
import { ModelCatalogService } from '../model-catalog/service.js';
import { ModelConfigService } from '../model-config/service.js';
import { GenerationJobManager } from '../jobs/service.js';
import { createInMemoryDatabase } from '../persistence/db.js';
import { ThreadService } from '../threads/service.js';
import { createApp } from './app.js';

const summaryMarkdown = `## 主题
Summary topic [1]

## 已确认的结论
- Confirmed conclusion [1]

## 关键机制与心智模型
- Key model [1]

## 未解决的问题
- Open question

## 下一步该问什么
- Next question`;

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
    async complete() {
      return { content: summaryMarkdown, promptTokens: 30, completionTokens: 20 };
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
  const exportService = new ExportService(db, context, modelCatalog, modelClient);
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
    exportService,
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

describe('export API', () => {
  it('exports context and subtree markdown and generates validated summaries', async () => {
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
    const thread = threads.createThread(a.user.id, { title: 'Export thread' });
    const modelRef = { id: model.modelId, source: 'system' as const };

    const root = conversation.createMessageNode(a.user.id, thread.id, {
      parentId: null,
      question: 'Root question',
      model: modelRef
    });
    await jobs.waitForJob(root.job.id);
    const left = conversation.createMessageNode(a.user.id, thread.id, {
      parentId: root.node.id,
      question: 'Left branch',
      model: modelRef
    });
    await jobs.waitForJob(left.job.id);
    const right = conversation.createMessageNode(a.user.id, thread.id, {
      parentId: root.node.id,
      question: 'Right branch',
      model: modelRef
    });
    await jobs.waitForJob(right.job.id);

    const contextExport = await a.agent.get(
      `/api/threads/${thread.id}/nodes/${left.node.id}/export/context`
    );
    expect(contextExport.status).toBe(200);
    expect(contextExport.body.filename).toContain('Export thread');
    expect(contextExport.body.content).toContain('Root question');
    expect(contextExport.body.content).toContain('Left branch');
    expect(contextExport.body.content).toContain('未进入上下文的兄弟分支');
    expect(contextExport.body.content).toContain('Right branch');

    const subtreeExport = await a.agent.get(
      `/api/threads/${thread.id}/nodes/${root.node.id}/export/subtree`
    );
    expect(subtreeExport.status).toBe(200);
    expect(subtreeExport.body.content).toContain('后续分支');
    expect(subtreeExport.body.content).toContain('Left branch');
    expect(subtreeExport.body.content).toContain('Right branch');

    const preview = await a.agent
      .post(`/api/threads/${thread.id}/summaries/preview`)
      .send({ nodeId: left.node.id, scope: 'context', model: modelRef });
    expect(preview.status).toBe(200);
    expect(preview.body.preview.nodeCount).toBe(2);
    expect(preview.body.preview.model.modelId).toBe(model.modelId);

    const summary = await a.agent
      .post(`/api/threads/${thread.id}/summaries`)
      .send({ nodeId: left.node.id, scope: 'context', model: modelRef });
    expect(summary.status).toBe(200);
    expect(summary.body.markdown).toContain('## 主题');
    expect(summary.body.markdown).toContain('[1]');
    expect(summary.body.filename).toContain('.md');
  });
});
