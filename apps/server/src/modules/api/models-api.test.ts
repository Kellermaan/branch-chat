import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { AuthService } from '../auth/service.js';
import { loadConfig } from '../infra/config.js';
import { MemoryEmailSender } from '../infra/email.js';
import type { ModelClient } from '../model-catalog/client.js';
import { ModelCatalogService } from '../model-catalog/service.js';
import { ModelConfigService } from '../model-config/service.js';
import { createInMemoryDatabase } from '../persistence/db.js';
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
    async complete() {
      throw new Error('complete is not used in model API tests');
    },
    async testConnection() {
      return undefined;
    }
  };
  const modelConfig = new ModelConfigService(db, config, auth, modelCatalog, modelClient);
  const app = createApp({ db, config, auth, modelCatalog, modelConfig, emailSender });
  return { app, db, config, auth, modelCatalog, modelConfig, emailSender };
}

async function registerVerified(auth: AuthService, email: string) {
  const registration = await auth.register({ email, password: 'password-12345' });
  return auth.verifyEmail(registration.verificationToken!);
}

async function loginAgent(app: ReturnType<typeof createTestApp>['app'], email: string, password: string) {
  const agent = request.agent(app);
  const response = await agent.post('/api/auth/login').send({ email, password });
  expect(response.status).toBe(200);
  return { agent, csrfToken: response.body.csrfToken as string, user: response.body.user };
}

const personalModel = {
  name: 'Personal Model',
  baseUrl: 'http://127.0.0.1:11434/v1',
  providerModel: 'personal-model',
  contextWindow: 32000,
  maxOutput: 4096,
  apiKey: 'sk-personal-secret',
  currentPassword: 'password-12345'
};

describe('model API', () => {
  it('manages personal models, availability, settings, and connection tests for the current account', async () => {
    const { app, auth, modelCatalog, modelConfig } = createTestApp();
    const admin = await auth.bootstrapAdmin('admin@example.com', 'admin-password-123');
    await registerVerified(auth, 'usera@example.com');
    await registerVerified(auth, 'userb@example.com');
    const systemModel = await modelCatalog.createAdminModel(admin.id, {
      name: 'System Model',
      baseUrl: 'http://127.0.0.1:11434/v1',
      providerModel: 'system-model',
      contextWindow: 64000,
      maxOutput: 4096,
      apiKey: 'sk-system-secret',
      currentPassword: 'admin-password-123',
      source: 'system'
    });
    const grantedModel = await modelCatalog.createAdminModel(admin.id, {
      name: 'Granted Model',
      baseUrl: 'http://127.0.0.1:11434/v1',
      providerModel: 'granted-model',
      contextWindow: 64000,
      maxOutput: 4096,
      apiKey: 'sk-granted-secret',
      currentPassword: 'admin-password-123',
      source: 'admin_granted',
      grantedUserIds: []
    });
    const userA = await auth.login({ email: 'usera@example.com', password: 'password-12345' });
    modelCatalog.setAdminModelGrants(admin.id, grantedModel.modelId, [userA.user.id]);

    const a = await loginAgent(app, 'usera@example.com', 'password-12345');
    const b = await loginAgent(app, 'userb@example.com', 'password-12345');

    const created = await a.agent
      .post('/api/models/personal')
      .set('X-CSRF-Token', a.csrfToken)
      .send(personalModel);
    expect(created.status).toBe(201);
    expect(created.body.model.keyMask).toBe('****cret');
    expect(JSON.stringify(created.body)).not.toContain('sk-personal-secret');

    const modelId = created.body.model.modelId as string;
    const available = await a.agent.get('/api/models/available');
    expect(available.status).toBe(200);
    expect(available.body.models.map((model: { modelId: string }) => model.modelId)).toEqual(
      expect.arrayContaining([systemModel.modelId, grantedModel.modelId, modelId])
    );
    expect(JSON.stringify(available.body)).not.toContain('sk-');

    const otherAvailable = await b.agent.get('/api/models/available');
    expect(otherAvailable.body.models.map((model: { modelId: string }) => model.modelId)).toEqual([
      systemModel.modelId
    ]);
    expect((await b.agent.get(`/api/models/personal/${modelId}`)).status).toBe(404);

    const missingCsrf = await a.agent.patch(`/api/models/personal/${modelId}`).send({
      name: 'Renamed',
      version: created.body.model.version
    });
    expect(missingCsrf.status).toBe(403);
    expect(missingCsrf.body.error.code).toBe('CSRF_INVALID');

    const renamed = await a.agent
      .patch(`/api/models/personal/${modelId}`)
      .set('X-CSRF-Token', a.csrfToken)
      .send({ name: 'Renamed', version: created.body.model.version });
    expect(renamed.status).toBe(200);
    expect(renamed.body.model.name).toBe('Renamed');

    const tested = await a.agent
      .post('/api/models/test-connection')
      .set('X-CSRF-Token', a.csrfToken)
      .send({ modelConfigId: modelId });
    expect(tested.status).toBe(200);
    expect(tested.body).toEqual({ ok: true });

    const settings = await a.agent
      .patch('/api/models/settings')
      .set('X-CSRF-Token', a.csrfToken)
      .send({ defaultModel: { id: modelId, source: 'user' } });
    expect(settings.status).toBe(200);
    expect(settings.body.settings.defaultModel).toEqual({ id: modelId, source: 'user' });

    await modelConfig.updateUserModel(userA.user.id, modelId, {
      enabled: false,
      version: renamed.body.model.version
    });
    const unavailable = await a.agent.get('/api/models/available');
    expect(unavailable.body.models.map((model: { modelId: string }) => model.modelId)).not.toContain(modelId);

    const deleted = await a.agent
      .delete(`/api/models/personal/${modelId}`)
      .set('X-CSRF-Token', a.csrfToken)
      .send({ currentPassword: 'password-12345', version: renamed.body.model.version + 1 });
    expect(deleted.status).toBe(204);
  });

  it('restricts admin model management and never exposes user secrets or workspace content', async () => {
    const { app, auth } = createTestApp();
    await auth.bootstrapAdmin('admin@example.com', 'admin-password-123');
    await registerVerified(auth, 'user@example.com');
    const user = await loginAgent(app, 'user@example.com', 'password-12345');
    const admin = await loginAgent(app, 'admin@example.com', 'admin-password-123');

    expect((await user.agent.get('/api/admin/models')).status).toBe(403);
    expect((await admin.agent.get('/api/models/available')).status).toBe(403);

    const created = await admin.agent
      .post('/api/admin/models')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        name: 'Granted Model',
        baseUrl: 'http://127.0.0.1:11434/v1',
        providerModel: 'granted-model',
        contextWindow: 64000,
        maxOutput: 4096,
        apiKey: 'sk-admin-secret',
        currentPassword: 'admin-password-123',
        source: 'admin_granted',
        grantedUserIds: [user.user.id]
      });
    expect(created.status).toBe(201);
    expect(created.body.model.grants).toHaveLength(1);
    expect(JSON.stringify(created.body)).not.toContain('sk-admin-secret');

    const users = await admin.agent.get('/api/admin/users').query({ query: 'user@' });
    expect(users.status).toBe(200);
    expect(users.body.users).toEqual([
      expect.objectContaining({ id: user.user.id, email: 'user@example.com', role: 'user' })
    ]);
    expect(JSON.stringify(users.body)).not.toContain('password');

    const logs = await admin.agent.get('/api/admin/audit-logs');
    expect(logs.status).toBe(200);
    expect(logs.body.logs[0].action).toBe('model.create');
    expect(JSON.stringify(logs.body)).not.toContain('sk-admin-secret');
  });
});
