import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ThreadSummary, UserSummary } from '@branch-chat/shared';
import { AuthProvider } from '../auth/AuthProvider';
import { AppRoutes } from './AppShell';

const verifiedUser: UserSummary = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'user@example.com',
  role: 'user',
  emailVerified: true,
  createdAt: '2026-12-16T00:00:00.000Z',
  version: 1
};

const adminUser: UserSummary = {
  ...verifiedUser,
  id: '00000000-0000-4000-8000-000000000002',
  email: 'admin@example.com',
  role: 'admin'
};

const workspaceThread: ThreadSummary = {
  id: '00000000-0000-4000-8000-000000000101',
  title: 'Workspace thread',
  nodeCount: 0,
  generatingNodeId: null,
  createdAt: '2026-12-16T01:00:00.000Z',
  updatedAt: '2026-12-16T02:00:00.000Z',
  version: 1
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function renderRoutes(path: string, user: UserSummary | null) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === '/api/auth/me') {
        return user
          ? jsonResponse({ user, csrfToken: 'csrf-token', expiresAt: '2027-01-15T00:00:00.000Z' })
          : jsonResponse({ error: { code: 'UNAUTHENTICATED', message: '请先登录。' } }, 401);
      }
      if (String(input) === '/api/threads') {
        return jsonResponse({ threads: [workspaceThread] });
      }
      if (String(input) === `/api/threads/${workspaceThread.id}`) {
        return jsonResponse({ thread: workspaceThread, nodes: [] });
      }
      if (String(input) === '/api/models/available') {
        return jsonResponse({ models: [] });
      }
      if (String(input) === '/api/models/settings') {
        return jsonResponse({ settings: { defaultModel: null, lastModel: null } });
      }
      if (String(input) === '/api/models/personal') {
        return jsonResponse({ models: [] });
      }
      if (String(input) === '/api/admin/models') {
        return jsonResponse({ models: [] });
      }
      if (String(input) === '/api/admin/audit-logs?limit=100') {
        return jsonResponse({ logs: [] });
      }
      if (String(input) === '/api/account/overview') {
        return jsonResponse({
          overview: {
            threadCount: 0,
            nodeCount: 0,
            mergeNodeCount: 0,
            activeGenerationCount: 0,
            personalModelCount: 0,
            totalTokens: 0,
            estimatedCost: 0
          }
        });
      }
      return jsonResponse({}, 404);
    })
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  return render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <MemoryRouter initialEntries={[path]}>
          <AppRoutes />
        </MemoryRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', ResizeObserverMock);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('application shell routes', () => {
  it('redirects unauthenticated workspace visits to login', async () => {
    renderRoutes('/workspace', null);

    expect(await screen.findByRole('heading', { name: '登录 Branch Chat' })).toBeInTheDocument();
  });

  it('renders the workspace for a verified user', async () => {
    renderRoutes('/workspace', verifiedUser);

    expect(await screen.findByRole('heading', { name: 'Workspace thread' })).toBeInTheDocument();
  });

  it('mounts account settings inside the workspace shell', async () => {
    renderRoutes('/workspace/settings', verifiedUser);

    expect(await screen.findByRole('heading', { name: '账号设置' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: '账号与安全' })).toBeInTheDocument();
  });

  it('redirects unverified accounts to the verification gate', async () => {
    renderRoutes('/workspace', { ...verifiedUser, emailVerified: false });

    expect(await screen.findByRole('heading', { name: '请验证你的邮箱' })).toBeInTheDocument();
  });

  it('separates administrator and user destinations', async () => {
    const adminRender = renderRoutes('/workspace', adminUser);
    expect(await screen.findByRole('heading', { name: '管理员后台' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: '模型目录' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: '操作审计' })).toBeInTheDocument();
    adminRender.unmount();

    renderRoutes('/admin', verifiedUser);
    expect(await screen.findByRole('heading', { name: 'Workspace thread' })).toBeInTheDocument();
  });

  it('shows a global offline notice without hiding the current route', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    renderRoutes('/login', null);

    expect(await screen.findByRole('heading', { name: '登录 Branch Chat' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText(/当前离线，无法保存修改/)).toBeInTheDocument());
  });
});
