import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AdminModelView } from '@branch-chat/shared';
import { AdminGrantManager } from './AdminGrantManager';

const existingGrant = {
  userId: '00000000-0000-4000-8000-000000000001',
  email: 'user@example.com',
  grantedAt: '2026-12-16T00:00:00.000Z'
};

const userB = {
  id: '00000000-0000-4000-8000-000000000003',
  email: 'userb@example.com',
  role: 'user' as const,
  emailVerified: true,
  createdAt: '2026-12-16T01:00:00.000Z'
};

const model: AdminModelView = {
  modelId: '00000000-0000-4000-8000-000000000401',
  source: 'admin_granted',
  name: 'Granted Model',
  providerModel: 'granted-chat',
  baseUrl: 'https://api.example.com/v1',
  contextWindow: 64000,
  maxOutput: 4096,
  inputPricePer1M: null,
  outputPricePer1M: null,
  keyMask: 'sk-****1234',
  hasKey: true,
  enabled: true,
  version: 1,
  createdAt: '2026-12-16T00:00:00.000Z',
  updatedAt: '2026-12-16T00:00:00.000Z',
  grants: [existingGrant]
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function renderManager(options: {
  online?: boolean;
  model?: AdminModelView;
  onUpdated?: (updated: AdminModelView) => void;
} = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AdminGrantManager
        model={options.model ?? model}
        online={options.online ?? true}
        onClose={vi.fn()}
        onUpdated={options.onUpdated ?? vi.fn()}
      />
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('AdminGrantManager', () => {
  it('searches ordinary users and grants a selected account', async () => {
    const updated: AdminModelView = {
      ...model,
      grants: [...model.grants, { userId: userB.id, email: userB.email, grantedAt: userB.createdAt }]
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/admin/users?query=userb') {
        return jsonResponse({ users: [userB] });
      }
      if (url === `/api/admin/models/${model.modelId}/grants` && init?.method === 'PUT') {
        return jsonResponse({ model: updated });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    const onUpdated = vi.fn();
    renderManager({ onUpdated });

    await userEvent.type(screen.getByLabelText('按邮箱搜索用户'), 'userb');
    await userEvent.click(screen.getByRole('button', { name: '搜索用户' }));
    expect(await screen.findByText('userb@example.com')).toBeInTheDocument();
    expect(screen.getByText('邮箱已验证')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: '授权给 userb@example.com' }));
    expect(await screen.findByText('已授权给 userb@example.com。')).toBeInTheDocument();
    expect(onUpdated).toHaveBeenCalledWith(updated);
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/admin/models/${model.modelId}/grants`,
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({ userIds: [existingGrant.userId, userB.id] })
      })
    );
  });

  it('revokes an existing grant through the grants endpoint', async () => {
    const updated: AdminModelView = { ...model, grants: [] };
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        return jsonResponse({ model: updated });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    const onUpdated = vi.fn();
    renderManager({ onUpdated });

    await userEvent.click(screen.getByRole('button', { name: '撤销 user@example.com 的授权' }));
    expect(await screen.findByText('已撤销 user@example.com 的授权。')).toBeInTheDocument();
    expect(onUpdated).toHaveBeenCalledWith(updated);
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/admin/models/${model.modelId}/grants`,
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({ userIds: [] })
      })
    );
  });

  it('shows user search loading and empty results', async () => {
    let resolveUsers: (response: Response) => void = () => undefined;
    const pending = new Promise<Response>((resolve) => {
      resolveUsers = resolve;
    });
    vi.stubGlobal('fetch', vi.fn(async () => pending));
    renderManager();

    await userEvent.type(screen.getByLabelText('按邮箱搜索用户'), 'nobody');
    await userEvent.click(screen.getByRole('button', { name: '搜索用户' }));
    expect(screen.getByText('正在搜索用户…')).toBeInTheDocument();
    resolveUsers(jsonResponse({ users: [] }));
    expect(await screen.findByText('未找到可添加的普通用户，或匹配账号均已获得授权。')).toBeInTheDocument();
  });

  it('shows a recoverable user search error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({}, 500)));
    renderManager();

    await userEvent.type(screen.getByLabelText('按邮箱搜索用户'), 'user');
    await userEvent.click(screen.getByRole('button', { name: '搜索用户' }));
    expect(await screen.findByText('请求失败，请稍后重试。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument();
  });

  it('blocks grant changes while offline and preserves search input', async () => {
    renderManager({ online: false });

    expect(screen.getByText(/当前离线，无法搜索用户或修改授权/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '搜索用户' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '撤销 user@example.com 的授权' })).toBeDisabled();
    await userEvent.type(screen.getByLabelText('按邮箱搜索用户'), 'offline-draft');
    expect(screen.getByLabelText('按邮箱搜索用户')).toHaveValue('offline-draft');
  });
});
