import { describe, expect, it } from 'vitest';
import { createInMemoryDatabase } from '../persistence/db.js';
import { MemoryEmailSender } from '../infra/email.js';
import { loadConfig } from '../infra/config.js';
import { AuthService } from '../auth/service.js';
import { ModelCatalogService } from './service.js';

async function createFixture() {
  const db = createInMemoryDatabase();
  const emailSender = new MemoryEmailSender();
  const config = loadConfig({
    NODE_ENV: 'test',
    APP_ORIGIN: 'http://localhost:5173',
    ALLOW_DEV_EMAIL_PREVIEW: 'true',
    ALLOW_PRIVATE_MODEL_URLS: 'true'
  });
  const auth = new AuthService(db, config, emailSender);
  const admin = await auth.bootstrapAdmin('admin@example.com', 'admin-password-123');
  const userA = await registerVerified(auth, 'usera@example.com');
  const userB = await registerVerified(auth, 'userb@example.com');
  const catalog = new ModelCatalogService(db, config, auth);
  return { db, auth, catalog, admin, userA, userB };
}

async function registerVerified(auth: AuthService, email: string) {
  const registration = await auth.register({ email, password: 'password-12345' });
  return auth.verifyEmail(registration.verificationToken!);
}

const baseModelInput = {
  name: 'System Model',
  baseUrl: 'http://127.0.0.1:11434/v1',
  providerModel: 'test-model',
  contextWindow: 128000,
  maxOutput: 4096,
  apiKey: 'sk-system-secret',
  currentPassword: 'admin-password-123',
  source: 'system' as const
};

describe('ModelCatalogService', () => {
  it('creates system models with encrypted keys and exposes them to users without plaintext keys', async () => {
    const { db, catalog, admin, userA } = await createFixture();
    const created = await catalog.createAdminModel(admin.id, baseModelInput);

    expect(created.name).toBe('System Model');
    expect(created.keyMask).toBe('****cret');
    expect(JSON.stringify(created)).not.toContain('sk-system-secret');
    expect(created.grants).toEqual([]);

    const row = db.prepare('SELECT encrypted_api_key, key_mask FROM model_configs WHERE id = ?').get(created.modelId) as {
      encrypted_api_key: string;
      key_mask: string;
    };
    expect(row.encrypted_api_key).not.toContain('sk-system-secret');
    expect(row.key_mask).toBe('****cret');

    const available = catalog.listAvailableModels(userA.id);
    expect(available).toHaveLength(1);
    expect(available[0]?.source).toBe('system');
    expect(JSON.stringify(available)).not.toContain('sk-system-secret');

    const resolved = catalog.resolveModelForUser(userA.id, { id: created.modelId, source: 'system' });
    expect(resolved.apiKey).toBe('sk-system-secret');
    expect(catalog.toModelSnapshot(resolved)).toMatchObject({
      modelId: created.modelId,
      source: 'system',
      name: 'System Model',
      contextWindow: 128000,
      maxOutput: 4096
    });
  });

  it('restricts admin-granted models to selected users and revokes access', async () => {
    const { catalog, admin, userA, userB } = await createFixture();
    const created = await catalog.createAdminModel(admin.id, {
      ...baseModelInput,
      name: 'Granted Model',
      source: 'admin_granted',
      grantedUserIds: [userA.id]
    });

    expect(catalog.listAvailableModels(userA.id).map((model) => model.modelId)).toContain(created.modelId);
    expect(catalog.listAvailableModels(userB.id).map((model) => model.modelId)).not.toContain(created.modelId);
    expect(() => catalog.resolveModelForUser(userB.id, { id: created.modelId, source: 'admin_granted' })).toThrow(
      '所选模型当前不可用'
    );

    catalog.setAdminModelGrants(admin.id, created.modelId, []);
    expect(catalog.listAvailableModels(userA.id)).toHaveLength(0);
    expect(() => catalog.resolveModelForUser(userA.id, { id: created.modelId, source: 'admin_granted' })).toThrow(
      '所选模型当前不可用'
    );
  });

  it('disables models for new calls and replaces keys with password re-verification', async () => {
    const { catalog, admin, userA } = await createFixture();
    const created = await catalog.createAdminModel(admin.id, baseModelInput);

    const disabled = await catalog.updateAdminModel(admin.id, created.modelId, {
      enabled: false,
      version: created.version
    });
    expect(disabled.enabled).toBe(false);
    expect(catalog.listAvailableModels(userA.id)).toHaveLength(0);
    expect(() => catalog.resolveModelForUser(userA.id, { id: created.modelId, source: 'system' })).toThrow(
      '所选模型当前不可用'
    );

    await expect(
      catalog.updateAdminModel(admin.id, created.modelId, {
        apiKey: 'sk-replacement-secret',
        version: disabled.version
      })
    ).rejects.toMatchObject({ code: 'REAUTH_REQUIRED' });

    const updated = await catalog.updateAdminModel(admin.id, created.modelId, {
      apiKey: 'sk-replacement-secret',
      currentPassword: 'admin-password-123',
      enabled: true,
      version: disabled.version
    });
    expect(updated.enabled).toBe(true);
    expect(updated.keyMask).toBe('****cret');
    const resolved = catalog.resolveModelForUser(userA.id, { id: created.modelId, source: 'system' });
    expect(resolved.apiKey).toBe('sk-replacement-secret');
  });

  it('rejects stale model versions and does not let admin edit user-owned models', async () => {
    const { db, catalog, admin, userA } = await createFixture();
    const created = await catalog.createAdminModel(admin.id, baseModelInput);
    await expect(
      catalog.updateAdminModel(admin.id, created.modelId, { name: 'Renamed', version: created.version + 10 })
    ).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });

    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO model_configs
       (id, source, owner_user_id, created_by, name, base_url, provider_model, context_window, max_output,
        encrypted_api_key, api_key_iv, api_key_tag, key_mask, has_key, enabled, version, created_at, updated_at)
       VALUES (?, 'user', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 1, ?, ?)`
    ).run(
      'user-model-1',
      userA.id,
      userA.id,
      'Private Model',
      'http://127.0.0.1:11434/v1',
      'private-model',
      10000,
      1000,
      'cipher',
      'iv',
      'tag',
      '****1234',
      now,
      now
    );

    expect(catalog.listAdminModels().map((model) => model.modelId)).not.toContain('user-model-1');
    await expect(
      catalog.updateAdminModel(admin.id, 'user-model-1', { name: 'Hacked', version: 1 })
    ).rejects.toMatchObject({ code: 'MODEL_NOT_FOUND' });
  });

  it('records audit metadata without keys and searches only account metadata', async () => {
    const { catalog, admin, userA } = await createFixture();
    await catalog.createAdminModel(admin.id, baseModelInput);

    const logs = catalog.listAuditLogs();
    expect(logs.some((log) => log.action === 'model.create')).toBe(true);
    expect(JSON.stringify(logs)).not.toContain('sk-system-secret');

    const users = catalog.searchUsers('usera');
    expect(users).toHaveLength(1);
    expect(users[0]).toMatchObject({ id: userA.id, email: 'usera@example.com', role: 'user' });
    expect(JSON.stringify(users)).not.toContain('password');
  });

  it('validates model dimensions, private URLs, and grant users', async () => {
    const { db, auth, catalog, admin } = await createFixture();
    await expect(
      catalog.createAdminModel(admin.id, { ...baseModelInput, maxOutput: 200000 })
    ).rejects.toMatchObject({ code: 'INVALID_MODEL_DIMENSIONS' });

    const strictCatalog = new ModelCatalogService(
      db,
      loadConfig({
        NODE_ENV: 'test',
        APP_ORIGIN: 'http://localhost:5173',
        ALLOW_DEV_EMAIL_PREVIEW: 'true',
        ALLOW_PRIVATE_MODEL_URLS: 'false'
      }),
      auth
    );
    await expect(
      strictCatalog.createAdminModel(admin.id, { ...baseModelInput, baseUrl: 'http://169.254.169.254/latest' })
    ).rejects.toMatchObject({ code: 'MODEL_URL_BLOCKED' });

    await expect(
      catalog.createAdminModel(admin.id, {
        ...baseModelInput,
        source: 'admin_granted',
        grantedUserIds: ['missing-user']
      })
    ).rejects.toMatchObject({ code: 'INVALID_GRANT_USER' });
  });
});
