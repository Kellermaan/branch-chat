import { describe, expect, it } from 'vitest';
import type { ModelClient, ModelConnectionConfig } from '../model-catalog/client.js';
import { ModelCatalogService } from '../model-catalog/service.js';
import { AuthService } from '../auth/service.js';
import { loadConfig } from '../infra/config.js';
import { MemoryEmailSender } from '../infra/email.js';
import { AppError } from '../infra/errors.js';
import { createInMemoryDatabase } from '../persistence/db.js';
import { ModelConfigService } from './service.js';

function createFakeClient() {
  const calls: ModelConnectionConfig[] = [];
  let failure: Error | null = null;
  const client: ModelClient = {
    async complete() {
      throw new Error('complete is not used in model-config tests');
    },
    async testConnection(config) {
      calls.push(config);
      if (failure) {
        throw failure;
      }
    }
  };
  return {
    client,
    calls,
    setFailure(error: Error | null) {
      failure = error;
    }
  };
}

async function registerVerified(auth: AuthService, email: string) {
  const registration = await auth.register({ email, password: 'password-12345' });
  return auth.verifyEmail(registration.verificationToken!);
}

async function createFixture(options: { allowPrivateModelUrls?: boolean } = {}) {
  const db = createInMemoryDatabase();
  const emailSender = new MemoryEmailSender();
  const config = loadConfig({
    NODE_ENV: 'test',
    APP_ORIGIN: 'http://localhost:5173',
    ALLOW_DEV_EMAIL_PREVIEW: 'true',
    ALLOW_PRIVATE_MODEL_URLS: options.allowPrivateModelUrls === false ? 'false' : 'true'
  });
  const auth = new AuthService(db, config, emailSender);
  const admin = await auth.bootstrapAdmin('admin@example.com', 'admin-password-123');
  const userA = await registerVerified(auth, 'usera@example.com');
  const userB = await registerVerified(auth, 'userb@example.com');
  const catalog = new ModelCatalogService(db, config, auth);
  const fakeClient = createFakeClient();
  const service = new ModelConfigService(db, config, auth, catalog, fakeClient.client);
  return { db, config, auth, admin, userA, userB, catalog, service, fakeClient };
}

const userModelInput = {
  name: 'My Local Model',
  baseUrl: 'http://127.0.0.1:11434/v1',
  providerModel: 'local-model',
  contextWindow: 32000,
  maxOutput: 4096,
  apiKey: 'sk-user-secret',
  currentPassword: 'password-12345'
};

describe('ModelConfigService', () => {
  it('creates encrypted user models and isolates them by owner', async () => {
    const { db, service, catalog, userA, userB } = await createFixture();
    const created = await service.createUserModel(userA.id, userModelInput);

    expect(created).toMatchObject({
      source: 'user',
      name: 'My Local Model',
      baseUrl: 'http://127.0.0.1:11434/v1',
      providerModel: 'local-model',
      keyMask: '****cret',
      hasKey: true,
      enabled: true,
      version: 1
    });
    expect(JSON.stringify(created)).not.toContain('sk-user-secret');

    const row = db
      .prepare('SELECT encrypted_api_key, key_mask FROM model_configs WHERE id = ?')
      .get(created.modelId) as { encrypted_api_key: string; key_mask: string };
    expect(row.encrypted_api_key).not.toContain('sk-user-secret');
    expect(row.key_mask).toBe('****cret');

    expect(service.listUserModels(userA.id).map((model) => model.modelId)).toEqual([created.modelId]);
    expect(service.listUserModels(userB.id)).toHaveLength(0);
    expect(() => service.getUserModel(userB.id, created.modelId)).toThrow('模型配置不存在');

    expect(catalog.listAvailableModels(userA.id).map((model) => model.modelId)).toContain(created.modelId);
    expect(catalog.listAvailableModels(userB.id).map((model) => model.modelId)).not.toContain(created.modelId);
    expect(catalog.resolveModelForUser(userA.id, { id: created.modelId, source: 'user' }).apiKey).toBe(
      'sk-user-secret'
    );
    expect(() => catalog.resolveModelForUser(userB.id, { id: created.modelId, source: 'user' })).toThrow(
      '所选模型当前不可用'
    );
  });

  it('updates user models with optimistic versions and password-gated key replacement', async () => {
    const { service, catalog, userA, userB } = await createFixture();
    const created = await service.createUserModel(userA.id, userModelInput);

    await expect(
      service.updateUserModel(userA.id, created.modelId, { name: 'Renamed', version: created.version + 1 })
    ).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });

    await expect(
      service.updateUserModel(userA.id, created.modelId, {
        apiKey: 'sk-replacement-secret',
        version: created.version
      })
    ).rejects.toMatchObject({ code: 'REAUTH_REQUIRED' });

    await expect(
      service.updateUserModel(userA.id, created.modelId, {
        apiKey: 'sk-replacement-secret',
        currentPassword: 'wrong-password',
        version: created.version
      })
    ).rejects.toMatchObject({ code: 'REAUTH_FAILED' });

    const updated = await service.updateUserModel(userA.id, created.modelId, {
      apiKey: 'sk-replacement-9999',
      currentPassword: 'password-12345',
      version: created.version
    });
    expect(updated.version).toBe(2);
    expect(updated.keyMask).toBe('****9999');
    expect(JSON.stringify(updated)).not.toContain('sk-replacement-9999');
    expect(catalog.resolveModelForUser(userA.id, { id: created.modelId, source: 'user' }).apiKey).toBe(
      'sk-replacement-9999'
    );

    await expect(
      service.updateUserModel(userB.id, created.modelId, { name: 'Hijacked', version: updated.version })
    ).rejects.toMatchObject({ code: 'MODEL_NOT_FOUND' });

    const renamed = await service.updateUserModel(userA.id, created.modelId, {
      name: 'Renamed Model',
      version: updated.version
    });
    expect(renamed.name).toBe('Renamed Model');
    expect(renamed.version).toBe(3);
  });

  it('deletes own models after reauthentication and clears default and last references', async () => {
    const { db, service, catalog, userA } = await createFixture();
    const created = await service.createUserModel(userA.id, userModelInput);
    const modelRef = { id: created.modelId, source: 'user' as const };
    service.setDefaultModel(userA.id, modelRef);
    service.setLastModel(userA.id, modelRef);

    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO threads (id, user_id, title, title_is_default, version, created_at, updated_at)
       VALUES ('thread-1', ?, 'Thread', 1, 1, ?, ?)`
    ).run(userA.id, now, now);
    db.prepare(
      `INSERT INTO nodes
       (id, thread_id, user_id, parent_id, kind, title, question, answer, status, model_snapshot,
        prompt_tokens, completion_tokens, tokens_estimated, cost_estimate, error_message, version,
        created_at, updated_at, started_at, completed_at)
       VALUES ('node-1', 'thread-1', ?, NULL, 'message', 'Node', 'Question', 'Answer', 'completed', ?,
               10, 5, 0, 0.001, NULL, 1, ?, ?, ?, ?)`
    ).run(
      userA.id,
      JSON.stringify({
        modelId: created.modelId,
        source: 'user',
        name: created.name,
        providerModel: created.providerModel,
        contextWindow: created.contextWindow,
        maxOutput: created.maxOutput,
        inputPricePer1M: null,
        outputPricePer1M: null
      }),
      now,
      now,
      now,
      now
    );

    await expect(
      service.deleteUserModel(userA.id, created.modelId, {
        currentPassword: 'wrong-password',
        version: created.version
      })
    ).rejects.toMatchObject({ code: 'REAUTH_FAILED' });
    await expect(
      service.deleteUserModel(userA.id, created.modelId, {
        currentPassword: 'password-12345',
        version: created.version + 1
      })
    ).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });

    await service.deleteUserModel(userA.id, created.modelId, {
      currentPassword: 'password-12345',
      version: created.version
    });
    expect(service.listUserModels(userA.id)).toHaveLength(0);
    expect(service.getSettings(userA.id)).toEqual({ defaultModel: null, lastModel: null });
    expect(catalog.listAvailableModels(userA.id)).toHaveLength(0);

    const node = db.prepare("SELECT model_snapshot FROM nodes WHERE id = 'node-1'").get() as {
      model_snapshot: string;
    };
    expect(JSON.parse(node.model_snapshot).modelId).toBe(created.modelId);
  });

  it('validates default and last model settings against the available model set', async () => {
    const { service, catalog, admin, userA } = await createFixture();
    const systemModel = await catalog.createAdminModel(admin.id, {
      name: 'System Model',
      baseUrl: 'http://127.0.0.1:11434/v1',
      providerModel: 'system-model',
      contextWindow: 64000,
      maxOutput: 4096,
      apiKey: 'sk-system-secret',
      currentPassword: 'admin-password-123',
      source: 'system'
    });
    const userModel = await service.createUserModel(userA.id, userModelInput);
    const systemRef = { id: systemModel.modelId, source: 'system' as const };
    const userRef = { id: userModel.modelId, source: 'user' as const };

    expect(service.setDefaultModel(userA.id, systemRef)).toEqual({
      defaultModel: systemRef,
      lastModel: null
    });
    expect(service.setLastModel(userA.id, userRef)).toEqual({
      defaultModel: systemRef,
      lastModel: userRef
    });
    expect(service.setDefaultModel(userA.id, null)).toEqual({
      defaultModel: null,
      lastModel: userRef
    });

    expect(() =>
      service.setDefaultModel(userA.id, { id: '00000000-0000-4000-8000-000000000000', source: 'system' })
    ).toThrow('所选模型当前不可用');

    await service.updateUserModel(userA.id, userModel.modelId, {
      enabled: false,
      version: userModel.version
    });
    expect(() => service.setDefaultModel(userA.id, userRef)).toThrow('所选模型当前不可用');
  });

  it('tests saved and unsaved model connections without leaking keys', async () => {
    const { service, userA, userB, fakeClient } = await createFixture();
    const created = await service.createUserModel(userA.id, userModelInput);

    await expect(service.testConnection(userA.id, { modelConfigId: created.modelId })).resolves.toEqual({ ok: true });
    expect(fakeClient.calls[0]).toEqual({
      baseUrl: 'http://127.0.0.1:11434/v1',
      apiKey: 'sk-user-secret',
      model: 'local-model'
    });

    await expect(
      service.testConnection(userA.id, {
        baseUrl: 'http://127.0.0.1:11434/v1/',
        providerModel: 'other-model',
        apiKey: 'sk-temp-secret'
      })
    ).resolves.toEqual({ ok: true });
    expect(fakeClient.calls[1]).toEqual({
      baseUrl: 'http://127.0.0.1:11434/v1',
      apiKey: 'sk-temp-secret',
      model: 'other-model'
    });

    fakeClient.setFailure(new Error('provider failed with sk-temp-secret'));
    await expect(
      service.testConnection(userA.id, {
        baseUrl: 'http://127.0.0.1:11434/v1',
        providerModel: 'other-model',
        apiKey: 'sk-temp-secret'
      })
    ).rejects.toMatchObject({
      code: 'MODEL_CONNECTION_FAILED',
      message: expect.not.stringContaining('sk-temp-secret')
    });

    fakeClient.setFailure(new AppError(400, 'MODEL_REQUEST_FAILED', '模型服务返回 401：[redacted]'));
    await expect(
      service.testConnection(userA.id, {
        baseUrl: 'http://127.0.0.1:11434/v1',
        providerModel: 'other-model',
        apiKey: 'sk-temp-secret'
      })
    ).rejects.toMatchObject({ code: 'MODEL_REQUEST_FAILED' });
    fakeClient.setFailure(null);

    await expect(service.testConnection(userB.id, { modelConfigId: created.modelId })).rejects.toMatchObject({
      code: 'MODEL_NOT_FOUND'
    });
    await expect(
      service.testConnection(userA.id, { source: 'system', modelConfigId: created.modelId })
    ).rejects.toMatchObject({ code: 'INVALID_MODEL_SOURCE' });
    await expect(service.testConnection(userA.id, { baseUrl: 'http://127.0.0.1:11434/v1' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR'
    });
  });

  it('validates model URLs, dimensions, and names before saving', async () => {
    const { service, userA } = await createFixture();
    await expect(
      service.createUserModel(userA.id, { ...userModelInput, maxOutput: 32000 })
    ).rejects.toMatchObject({ code: 'INVALID_MODEL_DIMENSIONS' });
    await expect(service.createUserModel(userA.id, { ...userModelInput, name: '   ' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR'
    });

    const strict = await createFixture({ allowPrivateModelUrls: false });
    await expect(
      strict.service.createUserModel(strict.userA.id, {
        ...userModelInput,
        baseUrl: 'http://169.254.169.254/latest'
      })
    ).rejects.toMatchObject({ code: 'MODEL_URL_BLOCKED' });

    const created = await strict.service.createUserModel(strict.userA.id, {
      ...userModelInput,
      baseUrl: 'https://8.8.8.8/v1'
    });
    await expect(
      strict.service.updateUserModel(strict.userA.id, created.modelId, {
        baseUrl: 'http://127.0.0.1:11434/v1',
        version: created.version
      })
    ).rejects.toMatchObject({ code: 'MODEL_URL_BLOCKED' });
  });
});
