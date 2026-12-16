import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AdminModelView, UserSummary } from '@branch-chat/shared';
import { AuthProvider } from '../auth/AuthProvider';
import { AdminPage } from './AdminPage';

const adminUser: UserSummary = {
  id: '00000000-0000-4000-8000-000000000002',
  email: 'admin@example.com',
  role: 'admin',
  emailVerified: true,
  createdAt: '2026-12-16T00:00:00.000Z',
  version: 1
};

const systemModel: AdminModelView = {
  modelId: '00000000-0000-4000-8000-000000000401',
  source: 'system',
  name: 'System Model',
  providerModel: 'system-chat',
  baseUrl: 'https://api.example.com/v1',
  contextWindow: 128000,
  maxOutput: 4096,
  inputPricePer1M: 1.5,
  outputPricePer1M: 4.5,
  keyMask: 'sk-****1111',
  hasKey: true,
  enabled: true,
  version: 1,
  createdAt: '2026-12-16T00:00:00.000Z',
  updatedAt: '2026-12-16T00:00:00.000Z',
  grants: []
};

const grantedModel: AdminModelView = {
  ...systemModel,
  modelId: '00000000-0000-4000-8000-000000000402',
  source: 'admin_granted',
  name: 'Granted Model',
  providerModel: 'granted-chat',
  keyMask: 'sk-****2222',
  grants: [
    {
      userId: '00000000-0000-4000-8000-000000000001',
      email: 'user@example.com',
      grantedAt: '2026-12-16T00:00:00.000Z'
    }
  ]
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function renderAdmin(options: {
  online?: boolean;
  models?: AdminModelView[];
  modelsResponse?: () => Promise<Response>;
  patchResponse?: () => Response;
} = {}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === '/api/auth/me') {
      return jsonResponse({ user: adminUser, csrfToken: 'csrf-token', expiresAt: '2027-01-15T00:00:00.000Z' });
    }
    if (url === `/api/admin/models/${grantedModel.modelId}` && init?.method === 'PATCH') {
      return options.patchResponse
        ? options.patchResponse()
        : jsonResponse({ model: { ...grantedModel, enabled: false, version: 2 } });
    }
    if (url === '/api/admin/models') {
      return options.modelsResponse ? options.modelsResponse() : jsonResponse({ models: options.models ?? [systemModel, grantedModel] });
    }
    if (url === '/api/admin/audit-logs?limit=100') {
      return jsonResponse({ logs: [] });
    }
    if (url === '/api/auth/logout') {
      return new Response(null, { status: 204 });
    }
    return jsonResponse({}, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const rendered = render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <MemoryRouter initialEntries={['/admin']}>
          <AdminPage onlineOverride={options.online ?? true} />
        </MemoryRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
  return { ...rendered, fetchMock };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('AdminPage model catalog', () => {
  it('lists system and granted models with masks and supports enabling changes', async () => {
    const { fetchMock } = renderAdmin();

    expect(await screen.findByRole('heading', { name: '系统提供' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '管理员授权' })).toBeInTheDocument();
    expect(screen.getByText(/sk-\*\*\*\*1111/)).toBeInTheDocument();
    expect(screen.getByText('已授权 1 位用户')).toBeInTheDocument();
    expect(JSON.stringify(fetchMock.mock.results)).not.toContain('sk-');

    const grantedGroup = screen.getByRole('region', { name: '管理员授权' });
    await userEvent.click(within(grantedGroup).getByRole('button', { name: '停用 Granted Model' }));

    expect(await screen.findByText('模型“Granted Model”已停用。')).toBeInTheDocument();
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/admin/models/${grantedModel.modelId}`,
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({ enabled: false, version: 1 })
        })
      );
    });
  });

  it('shows loading and empty states', async () => {
    let resolveModels: (response: Response) => void = () => undefined;
    const pending = new Promise<Response>((resolve) => {
      resolveModels = resolve;
    });
    renderAdmin({ modelsResponse: () => pending });
    expect(await screen.findByText('正在加载模型目录…')).toBeInTheDocument();
    resolveModels(jsonResponse({ models: [] }));
    expect(await screen.findByText(/还没有系统或管理员授权模型/)).toBeInTheDocument();
  });

  it('shows a recoverable catalog error state', async () => {
    renderAdmin({ modelsResponse: async () => jsonResponse({}, 500) });
    expect(await screen.findByText('请求失败，请稍后重试。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument();
  });

  it('blocks toggles while offline and preserves the catalog state', async () => {
    renderAdmin({ online: false });

    expect(await screen.findByText(/当前离线，无法保存模型配置/)).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: '停用 Granted Model' })).toBeDisabled();
  });

  it('opens grant management only for admin-granted models', async () => {
    renderAdmin();

    expect(await screen.findByRole('button', { name: '管理 Granted Model 授权' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '管理 System Model 授权' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '管理 Granted Model 授权' }));

    expect(await screen.findByRole('heading', { name: '管理授权：Granted Model' })).toBeInTheDocument();
    expect(screen.getByText('user@example.com')).toBeInTheDocument();
  });

  it('offers a catalog refresh when a toggle hits a version conflict', async () => {
    renderAdmin({
      models: [grantedModel],
      patchResponse: () => jsonResponse({
        error: { code: 'VERSION_CONFLICT', message: '模型配置已在其他位置更新，请刷新后重试。' }
      }, 409)
    });

    await userEvent.click(await screen.findByRole('button', { name: '停用 Granted Model' }));
    expect(await screen.findByText('模型配置已在其他位置更新，请刷新后重试。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '刷新模型目录' })).toBeInTheDocument();
  });
});
