import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ThreadDetail, ThreadSummary } from '@branch-chat/shared';
import { AuthProvider } from '../auth/AuthProvider';
import { ThreadContentPlaceholder, ThreadWorkspacePage } from './ThreadWorkspacePage';
import { WorkspaceIndex, WorkspaceShell } from './WorkspaceShell';

const threadA: ThreadSummary = {
  id: '00000000-0000-4000-8000-000000000101',
  title: 'Alpha thread',
  nodeCount: 3,
  generatingNodeId: null,
  createdAt: '2026-12-16T01:00:00.000Z',
  updatedAt: '2026-12-16T02:00:00.000Z',
  version: 2
};

const threadB: ThreadSummary = {
  ...threadA,
  id: '00000000-0000-4000-8000-000000000102',
  title: 'Beta thread',
  nodeCount: 0,
  version: 1
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function renderWorkspace(initialEntry: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <Routes>
            <Route path="/workspace" element={<WorkspaceShell />}>
              <Route index element={<WorkspaceIndex />} />
              <Route path=":threadId" element={<ThreadWorkspacePage />}>
                <Route index element={<ThreadContentPlaceholder />} />
              </Route>
            </Route>
            <Route path="/login" element={<div>login-page</div>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}

function installFetch(threads: ThreadSummary[], extra?: (url: string, init?: RequestInit) => Response | undefined) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === '/api/auth/me') {
      return jsonResponse({
        user: {
          id: '00000000-0000-4000-8000-000000000001',
          email: 'user@example.com',
          role: 'user',
          emailVerified: true,
          createdAt: '2026-12-16T00:00:00.000Z',
          version: 1
        },
        csrfToken: 'csrf-token',
        expiresAt: '2027-01-15T00:00:00.000Z'
      });
    }
    const custom = extra?.(url, init);
    if (custom) {
      return custom;
    }
    if (url === '/api/threads') {
      return jsonResponse({ threads });
    }
    if (url.startsWith('/api/threads/')) {
      const id = url.split('/').pop()!;
      const thread = threads.find((item) => item.id === id) ?? threadA;
      return jsonResponse({ thread, nodes: [] } satisfies ThreadDetail);
    }
    return jsonResponse({}, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  act(() => {
    window.dispatchEvent(new Event('online'));
  });
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('workspace threads', () => {
  it('lists threads and opens the selected thread', async () => {
    installFetch([threadA, threadB]);
    renderWorkspace('/workspace');

    expect(await screen.findByText('Alpha thread')).toBeInTheDocument();
    expect(screen.getByText('Beta thread')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Alpha thread' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('link', { name: /Beta thread/ }));
    expect(await screen.findByRole('heading', { name: 'Beta thread' })).toBeInTheDocument();
  });

  it('creates a default thread when the account has none', async () => {
    const created: ThreadSummary = { ...threadA, id: '00000000-0000-4000-8000-000000000103', title: '新会话', nodeCount: 0 };
    const fetchMock = installFetch([], (url, init) => {
      if (url === '/api/threads' && init?.method === 'POST') {
        return jsonResponse({ thread: created }, 201);
      }
      return undefined;
    });
    renderWorkspace('/workspace');

    expect(await screen.findByRole('heading', { name: '新会话' })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/threads', expect.objectContaining({ method: 'POST' }));
  });

  it('confirms deletion with node count and sends the thread version', async () => {
    const fetchMock = installFetch([threadA], (url, init) => {
      if (url === `/api/threads/${threadA.id}` && init?.method === 'DELETE') {
        return jsonResponse({ deletedNodeCount: 3 });
      }
      return undefined;
    });
    renderWorkspace(`/workspace/${threadA.id}`);

    await screen.findByRole('heading', { name: 'Alpha thread' });
    await userEvent.click(screen.getByRole('button', { name: '删除当前会话' }));
    expect(await screen.findByRole('dialog', { name: '删除会话' })).toHaveTextContent('3 个节点');
    await userEvent.click(screen.getByRole('button', { name: '确认删除会话' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/threads/${threadA.id}`,
        expect.objectContaining({
          method: 'DELETE',
          body: JSON.stringify({ version: threadA.version, confirm: true })
        })
      );
    });
  });

  it('blocks thread creation, rename, and deletion controls while offline', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    installFetch([threadA]);
    renderWorkspace(`/workspace/${threadA.id}`);

    expect(await screen.findByRole('heading', { name: 'Alpha thread' })).toBeInTheDocument();
    expect(await screen.findByText('离线')).toBeInTheDocument();
    expect(screen.getByText(/当前离线，无法创建、重命名或删除会话/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新建会话' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '重命名当前会话' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '删除当前会话' })).toBeDisabled();
    expect(screen.getByRole('button', { name: `重命名 ${threadA.title}` })).toBeDisabled();
    expect(screen.getByRole('button', { name: `删除 ${threadA.title}` })).toBeDisabled();
  });

  it('keeps a rename draft and blocks dialog submission when connectivity drops', async () => {
    let online = true;
    vi.spyOn(window.navigator, 'onLine', 'get').mockImplementation(() => online);
    installFetch([threadA]);
    renderWorkspace(`/workspace/${threadA.id}`);

    await screen.findByRole('heading', { name: 'Alpha thread' });
    await userEvent.click(screen.getByRole('button', { name: '重命名当前会话' }));
    const input = await screen.findByLabelText('会话标题');
    await userEvent.clear(input);
    await userEvent.type(input, 'Offline draft');
    online = false;
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });

    expect(await screen.findByText(/当前离线，无法保存会话标题/)).toBeInTheDocument();
    expect(input).toHaveValue('Offline draft');
    expect(screen.getByRole('button', { name: '保存标题' })).toBeDisabled();
  });
});
