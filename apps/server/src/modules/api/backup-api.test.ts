import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { AuthService } from '../auth/service.js';
import { AccountBackupService } from '../export/backup.js';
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
    throw new Error('Model calls are not used in backup API tests');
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
  const backup = new AccountBackupService(db, auth, modelCatalog);
  const app = createApp({
    db,
    config,
    auth,
    modelCatalog,
    modelConfig,
    threads,
    jobs,
    backup,
    emailSender
  });
  return { app, auth, modelConfig, threads };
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

describe('backup API', () => {
  it('exports sanitized backups, validates previews, and restores metadata after confirmation', async () => {
    const { app, auth, modelConfig, threads } = createTestApp();
    await registerVerified(auth, 'usera@example.com');
    const a = await loginAgent(app, 'usera@example.com');
    threads.createThread(a.user.id, { title: 'Backed up thread' });
    await modelConfig.createUserModel(a.user.id, {
      name: 'Personal Model',
      baseUrl: 'http://127.0.0.1:11434/v1',
      providerModel: 'personal-model',
      contextWindow: 32000,
      maxOutput: 4096,
      apiKey: 'sk-personal-secret',
      currentPassword: 'password-12345'
    });

    const exported = await a.agent.get('/api/account/backup');
    expect(exported.status).toBe(200);
    expect(exported.body.filename).toContain('.json');
    expect(exported.body.content).not.toContain('sk-personal-secret');
    const backup = JSON.parse(exported.body.content as string) as {
      threads: Array<{ title: string }>;
      personalModels: Array<{ name: string }>;
    };
    expect(backup.threads.map((thread) => thread.title)).toContain('Backed up thread');
    expect(backup.personalModels.map((model) => model.name)).toContain('Personal Model');

    const preview = await a.agent.post('/api/account/backup/preview').send({ backup });
    expect(preview.status).toBe(200);
    expect(preview.body.preview.threadCount).toBe(1);
    expect(preview.body.preview.personalModelCount).toBe(1);

    const invalid = await a.agent
      .post('/api/account/backup/preview')
      .send({ backup: { version: 1, threads: [], nodes: [{ id: 'bad' }] } });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe('INVALID_BACKUP');

    threads.deleteThread(a.user.id, threads.listThreads(a.user.id)[0]!.id, {
      version: threads.listThreads(a.user.id)[0]!.version,
      confirm: true
    });

    const missingCsrf = await a.agent
      .post('/api/account/backup/import')
      .send({ backup, currentPassword: 'password-12345', confirmReplace: true });
    expect(missingCsrf.status).toBe(403);
    expect(missingCsrf.body.error.code).toBe('CSRF_INVALID');

    const imported = await a.agent
      .post('/api/account/backup/import')
      .set('X-CSRF-Token', a.csrfToken)
      .send({ backup, currentPassword: 'password-12345', confirmReplace: true });
    expect(imported.status).toBe(200);
    expect(imported.body.result.threadCount).toBe(1);
    expect(imported.body.result.personalModelCount).toBe(1);
    expect(threads.listThreads(a.user.id)[0]?.title).toBe('Backed up thread');
    expect(modelConfig.listUserModels(a.user.id)[0]).toMatchObject({ hasKey: false });
  });
});
