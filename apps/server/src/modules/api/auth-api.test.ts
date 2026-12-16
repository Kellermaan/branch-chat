import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createInMemoryDatabase } from '../persistence/db.js';
import { MemoryEmailSender } from '../infra/email.js';
import { loadConfig } from '../infra/config.js';
import { AuthService } from '../auth/service.js';
import { ModelCatalogService } from '../model-catalog/service.js';
import { ModelConfigService } from '../model-config/service.js';
import type { ModelClient } from '../model-catalog/client.js';
import { createApp } from './app.js';

const noopModelClient: ModelClient = {
  async complete() {
    throw new Error('Model calls are not used in auth API tests');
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
  const app = createApp({ db, config, auth, modelCatalog, modelConfig, emailSender });
  return { app, db, emailSender, auth, config };
}

function tokenFromUrl(url: string): string {
  return new URL(url).searchParams.get('token') ?? '';
}

async function registerAndVerify(app: ReturnType<typeof createTestApp>['app'], email = 'user@example.com') {
  const registerResponse = await request(app).post('/api/auth/register').send({
    email,
    password: 'password-12345'
  });
  expect(registerResponse.status).toBe(201);
  const verifyToken = tokenFromUrl(registerResponse.body.devVerificationUrl);
  const verifyResponse = await request(app).post('/api/auth/verify-email').send({ token: verifyToken });
  expect(verifyResponse.status).toBe(200);
  return verifyResponse.body.user;
}

describe('auth API', () => {
  it('registers, verifies, logs in, returns CSRF, and logs out with an HttpOnly cookie', async () => {
    const { app } = createTestApp();
    const user = await registerAndVerify(app);
    expect(user.emailVerified).toBe(true);

    const agent = request.agent(app);
    const login = await agent.post('/api/auth/login').send({ email: 'user@example.com', password: 'password-12345' });
    expect(login.status).toBe(200);
    expect(login.body.user.email).toBe('user@example.com');
    expect(login.body.csrfToken).toBeTruthy();
    expect(login.body.token).toBeUndefined();
    expect(login.headers['set-cookie']?.[0]).toContain('HttpOnly');
    expect(login.headers['set-cookie']?.[0]).toContain('SameSite=Lax');

    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe('user@example.com');
    expect(me.body.csrfToken).toBe(login.body.csrfToken);

    const logout = await agent.post('/api/auth/logout');
    expect(logout.status).toBe(204);
    expect((await agent.get('/api/auth/me')).status).toBe(401);
  });

  it('requires CSRF for authenticated mutations and rejects cross-origin requests', async () => {
    const { app } = createTestApp();
    await registerAndVerify(app);
    const agent = request.agent(app);
    const login = await agent.post('/api/auth/login').send({ email: 'user@example.com', password: 'password-12345' });
    const csrfToken = login.body.csrfToken as string;

    const missingCsrf = await agent.post('/api/auth/change-password').send({
      currentPassword: 'password-12345',
      newPassword: 'new-password-67890'
    });
    expect(missingCsrf.status).toBe(403);
    expect(missingCsrf.body.error.code).toBe('CSRF_INVALID');

    const withCsrf = await agent
      .post('/api/auth/change-password')
      .set('X-CSRF-Token', csrfToken)
      .send({ currentPassword: 'password-12345', newPassword: 'new-password-67890' });
    expect(withCsrf.status).toBe(200);

    const crossOrigin = await request(app)
      .post('/api/auth/login')
      .set('Origin', 'https://evil.example')
      .send({ email: 'user@example.com', password: 'new-password-67890' });
    expect(crossOrigin.status).toBe(403);
    expect(crossOrigin.body.error.code).toBe('ORIGIN_MISMATCH');
  });

  it('supports forgot-password and reset-password without revealing missing accounts', async () => {
    const { app, emailSender } = createTestApp();
    await registerAndVerify(app);
    emailSender.messages.length = 0;

    const missing = await request(app).post('/api/auth/forgot-password').send({ email: 'missing@example.com' });
    expect(missing.status).toBe(202);
    expect(missing.body.devResetUrl).toBeUndefined();
    expect(emailSender.messages).toHaveLength(0);

    const existing = await request(app).post('/api/auth/forgot-password').send({ email: 'user@example.com' });
    expect(existing.status).toBe(202);
    expect(existing.body.devResetUrl).toContain('/reset-password?token=');
    const token = tokenFromUrl(existing.body.devResetUrl);
    const reset = await request(app).post('/api/auth/reset-password').send({ token, newPassword: 'new-password-67890' });
    expect(reset.status).toBe(200);
    const oldLogin = await request(app).post('/api/auth/login').send({ email: 'user@example.com', password: 'password-12345' });
    expect(oldLogin.status).toBe(401);
    const newLogin = await request(app).post('/api/auth/login').send({ email: 'user@example.com', password: 'new-password-67890' });
    expect(newLogin.status).toBe(200);
  });

  it('validates request bodies and returns stable error codes', async () => {
    const { app } = createTestApp();
    const response = await request(app).post('/api/auth/register').send({ email: 'not-an-email', password: 'short' });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.details).toBeTruthy();

    const notFound = await request(app).get('/api/does-not-exist');
    expect(notFound.status).toBe(404);
    expect(notFound.body.error.code).toBe('NOT_FOUND');
  });

  it('returns health without exposing server internals', async () => {
    const { app } = createTestApp();
    const response = await request(app).get('/api/health');
    expect(response.status).toBe(200);
    expect(response.body.status).toBe('ok');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-frame-options']).toBe('DENY');
  });
});
