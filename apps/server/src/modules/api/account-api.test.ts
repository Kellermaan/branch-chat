import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { AccountService } from '../accounts/service.js';
import { AuthService } from '../auth/service.js';
import { loadConfig } from '../infra/config.js';
import { MemoryEmailSender } from '../infra/email.js';
import type { ModelClient } from '../model-catalog/client.js';
import { ModelCatalogService } from '../model-catalog/service.js';
import { ModelConfigService } from '../model-config/service.js';
import { GenerationJobManager } from '../jobs/service.js';
import { createInMemoryDatabase } from '../persistence/db.js';
import { ThreadService } from '../threads/service.js';
import { createApp } from './app.js';

const noopModelClient: ModelClient = {
  async complete() {
    throw new Error('Model calls are not used in account API tests');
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
  const jobs = new GenerationJobManager(db, noopModelClient);
  const accounts = new AccountService(db, auth);
  const app = createApp({
    db,
    config,
    auth,
    modelCatalog,
    modelConfig,
    threads,
    jobs,
    accounts,
    emailSender
  });
  return { app, db, auth, modelConfig, threads };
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

describe('account API', () => {
  it('reports overview data, clears conversation data, and deletes the account with confirmation', async () => {
    const { app, db, auth, modelConfig, threads } = createTestApp();
    await registerVerified(auth, 'usera@example.com');
    await registerVerified(auth, 'userb@example.com');
    const a = await loginAgent(app, 'usera@example.com');
    const b = await loginAgent(app, 'userb@example.com');
    threads.createThread(a.user.id, { title: 'First thread' });
    await modelConfig.createUserModel(a.user.id, {
      name: 'Personal Model',
      baseUrl: 'http://127.0.0.1:11434/v1',
      providerModel: 'personal-model',
      contextWindow: 32000,
      maxOutput: 4096,
      apiKey: 'sk-personal-secret',
      currentPassword: 'password-12345'
    });
    threads.createThread(b.user.id, { title: 'Other account thread' });

    const overview = await a.agent.get('/api/account/overview');
    expect(overview.status).toBe(200);
    expect(overview.body.overview).toMatchObject({
      threadCount: 1,
      personalModelCount: 1,
      activeGenerationCount: 0
    });

    const badClear = await a.agent
      .post('/api/account/clear-data')
      .set('X-CSRF-Token', a.csrfToken)
      .send({ currentPassword: 'password-12345', confirmText: 'wrong' });
    expect(badClear.status).toBe(400);

    const cleared = await a.agent
      .post('/api/account/clear-data')
      .set('X-CSRF-Token', a.csrfToken)
      .send({ currentPassword: 'password-12345', confirmText: '清空全部会话数据' });
    expect(cleared.status).toBe(200);
    expect(cleared.body.result.deletedThreadCount).toBe(1);
    expect((await a.agent.get('/api/account/overview')).body.overview).toMatchObject({
      threadCount: 0,
      personalModelCount: 1
    });
    expect(threads.listThreads(b.user.id)).toHaveLength(1);

    threads.createThread(a.user.id, { title: 'Second thread' });
    const badDelete = await a.agent
      .delete('/api/account')
      .set('X-CSRF-Token', a.csrfToken)
      .send({ currentPassword: 'password-12345', confirmEmail: 'other@example.com' });
    expect(badDelete.status).toBe(400);

    const deleted = await a.agent
      .delete('/api/account')
      .set('X-CSRF-Token', a.csrfToken)
      .send({ currentPassword: 'password-12345', confirmEmail: 'usera@example.com' });
    expect(deleted.status).toBe(200);
    expect(deleted.body.result.deletedThreadCount).toBe(1);
    expect(deleted.body.result.deletedPersonalModelCount).toBe(1);
    expect(deleted.headers['set-cookie']?.[0]).toContain('bc_session=');
    expect((await a.agent.get('/api/auth/me')).status).toBe(401);
    expect(db.prepare('SELECT COUNT(*) AS count FROM users WHERE email = ?').get('usera@example.com')).toEqual({
      count: 0
    });
    expect(threads.listThreads(b.user.id)).toHaveLength(1);
  });
});
