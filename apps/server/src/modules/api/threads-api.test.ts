import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { AuthService } from '../auth/service.js';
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
    throw new Error('Model calls are not used in thread API tests');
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
    SESSION_COOKIE_SECURE: 'false'
  });
  const auth = new AuthService(db, config, emailSender);
  const modelCatalog = new ModelCatalogService(db, config, auth);
  const modelConfig = new ModelConfigService(db, config, auth, modelCatalog, noopModelClient);
  const threads = new ThreadService(db);
  const app = createApp({ db, config, auth, modelCatalog, modelConfig, threads, emailSender });
  return { app, auth };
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

describe('thread API', () => {
  it('creates, lists, renames, reads, and deletes account-scoped threads', async () => {
    const { app, auth } = createTestApp();
    await registerVerified(auth, 'usera@example.com');
    const a = await loginAgent(app, 'usera@example.com');

    const empty = await a.agent.get('/api/threads');
    expect(empty.status).toBe(200);
    expect(empty.body.threads).toEqual([]);

    const created = await a.agent
      .post('/api/threads')
      .set('X-CSRF-Token', a.csrfToken)
      .send({});
    expect(created.status).toBe(201);
    expect(created.body.thread.title).toBe('新会话');
    expect(created.body.thread.version).toBe(1);

    const threadId = created.body.thread.id as string;
    const renamed = await a.agent
      .patch(`/api/threads/${threadId}`)
      .set('X-CSRF-Token', a.csrfToken)
      .send({ title: 'Architecture notes', version: 1 });
    expect(renamed.status).toBe(200);
    expect(renamed.body.thread.title).toBe('Architecture notes');
    expect(renamed.body.thread.version).toBe(2);

    const detail = await a.agent.get(`/api/threads/${threadId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.thread.title).toBe('Architecture notes');
    expect(detail.body.nodes).toEqual([]);

    const stale = await a.agent
      .patch(`/api/threads/${threadId}`)
      .set('X-CSRF-Token', a.csrfToken)
      .send({ title: 'Stale', version: 1 });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');

    const deleted = await a.agent
      .delete(`/api/threads/${threadId}`)
      .set('X-CSRF-Token', a.csrfToken)
      .send({ version: 2, confirm: true });
    expect(deleted.status).toBe(200);
    expect(deleted.body.deletedNodeCount).toBe(0);
    expect((await a.agent.get('/api/threads')).body.threads).toEqual([]);
  });

  it('isolates threads between accounts and enforces CSRF and verification', async () => {
    const { app, auth } = createTestApp();
    const unverified = await auth.register({ email: 'unverified@example.com', password: 'password-12345' });
    expect(unverified.created).toBe(true);
    const unverifiedAgent = request.agent(app);
    const unverifiedLogin = await unverifiedAgent
      .post('/api/auth/login')
      .send({ email: 'unverified@example.com', password: 'password-12345' });
    expect(
      (
        await unverifiedAgent
          .post('/api/threads')
          .set('X-CSRF-Token', unverifiedLogin.body.csrfToken)
          .send({})
      ).status
    ).toBe(403);

    await registerVerified(auth, 'usera@example.com');
    await registerVerified(auth, 'userb@example.com');
    const a = await loginAgent(app, 'usera@example.com');
    const b = await loginAgent(app, 'userb@example.com');

    const missingCsrf = await a.agent.post('/api/threads').send({});
    expect(missingCsrf.status).toBe(403);
    expect(missingCsrf.body.error.code).toBe('CSRF_INVALID');

    const created = await a.agent
      .post('/api/threads')
      .set('X-CSRF-Token', a.csrfToken)
      .send({ title: 'Private thread' });
    const threadId = created.body.thread.id as string;

    const forbidden = await b.agent.get(`/api/threads/${threadId}`);
    expect(forbidden.status).toBe(404);
    expect(JSON.stringify(forbidden.body)).not.toContain('Private thread');
    expect((await b.agent.get('/api/threads')).body.threads).toEqual([]);
  });
});
