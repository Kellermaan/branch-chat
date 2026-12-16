import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AdminModelView } from '@branch-chat/shared';
import { adminApi } from './admin-api';

const model: AdminModelView = {
  modelId: '00000000-0000-4000-8000-000000000401',
  source: 'admin_granted',
  name: 'Granted Model',
  providerModel: 'granted-chat',
  baseUrl: 'https://api.example.com/v1',
  contextWindow: 64000,
  maxOutput: 4096,
  inputPricePer1M: 1.5,
  outputPricePer1M: 4.5,
  keyMask: 'sk-****1234',
  hasKey: true,
  enabled: true,
  version: 1,
  createdAt: '2026-12-16T00:00:00.000Z',
  updatedAt: '2026-12-16T00:00:00.000Z',
  grants: []
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('adminApi', () => {
  it('creates and updates model configurations and grants through admin endpoints', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/admin/models' && init?.method === 'POST') {
        return jsonResponse({ model }, 201);
      }
      if (url === `/api/admin/models/${model.modelId}` && init?.method === 'PATCH') {
        return jsonResponse({ model: { ...model, enabled: false, version: 2 } });
      }
      if (url === `/api/admin/models/${model.modelId}/grants` && init?.method === 'PUT') {
        return jsonResponse({
          model: {
            ...model,
            grants: [{ userId: '00000000-0000-4000-8000-000000000001', email: 'user@example.com', grantedAt: model.createdAt }]
          }
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    await adminApi.createModel({
      name: model.name,
      baseUrl: model.baseUrl,
      providerModel: model.providerModel,
      contextWindow: model.contextWindow,
      maxOutput: model.maxOutput,
      inputPricePer1M: model.inputPricePer1M,
      outputPricePer1M: model.outputPricePer1M,
      source: 'admin_granted',
      apiKey: 'sk-secret',
      currentPassword: 'admin-password-123',
      enabled: true
    });
    await adminApi.updateModel(model.modelId, { enabled: false, version: 1 });
    await adminApi.setGrants(model.modelId, ['00000000-0000-4000-8000-000000000001']);

    expect(fetchMock).toHaveBeenCalledWith('/api/admin/models', expect.objectContaining({ method: 'POST' }));
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/admin/models/${model.modelId}`,
      expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ enabled: false, version: 1 }) })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/admin/models/${model.modelId}/grants`,
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({ userIds: ['00000000-0000-4000-8000-000000000001'] })
      })
    );
  });

  it('lists models, searches users, and loads audit metadata', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/admin/models') {
        return jsonResponse({ models: [model] });
      }
      if (url === '/api/admin/users?query=user%40example.com') {
        return jsonResponse({
          users: [
            {
              id: '00000000-0000-4000-8000-000000000001',
              email: 'user@example.com',
              role: 'user',
              emailVerified: true,
              createdAt: model.createdAt
            }
          ]
        });
      }
      if (url === '/api/admin/audit-logs?limit=25') {
        return jsonResponse({
          logs: [
            {
              id: '00000000-0000-4000-8000-000000000501',
              actorUserId: '00000000-0000-4000-8000-000000000002',
              action: 'model.create',
              targetType: 'model',
              targetId: model.modelId,
              metadata: { source: 'system', grantCount: 0 },
              createdAt: model.createdAt
            }
          ]
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    expect(await adminApi.models()).toHaveLength(1);
    expect((await adminApi.users(' user@example.com '))[0].email).toBe('user@example.com');
    expect((await adminApi.auditLogs(25))[0].action).toBe('model.create');
  });
});
