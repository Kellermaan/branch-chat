import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UserSummary } from '@branch-chat/shared';
import { AuthProvider } from '../auth/AuthProvider';
import { SettingsPage } from './SettingsPage';

const user: UserSummary = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'user@example.com',
  role: 'user',
  emailVerified: true,
  createdAt: '2026-12-16T00:00:00.000Z',
  version: 1
};

const overview = {
  threadCount: 3,
  nodeCount: 8,
  mergeNodeCount: 1,
  activeGenerationCount: 0,
  personalModelCount: 2,
  totalTokens: 12345,
  estimatedCost: 0.42
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function baseFetch(input: RequestInfo | URL, init?: RequestInit): Response | null {
  const url = String(input);
  if (url === '/api/auth/me') {
    return jsonResponse({ user, csrfToken: 'csrf-token', expiresAt: '2027-01-15T00:00:00.000Z' });
  }
  if (url === '/api/models/available') {
    return jsonResponse({ models: [] });
  }
  if (url === '/api/models/settings') {
    return jsonResponse({ settings: { defaultModel: null, lastModel: null } });
  }
  if (url === '/api/models/personal') {
    return jsonResponse({ models: [] });
  }
  if (url === '/api/account/overview') {
    return jsonResponse({ overview });
  }
  if (url === '/api/auth/logout' && init?.method === 'POST') {
    return new Response(null, { status: 204 });
  }
  return null;
}

function renderSettings() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <MemoryRouter initialEntries={['/workspace/settings']}>
          <Routes>
            <Route path="/workspace/settings" element={<SettingsPage onlineOverride />} />
            <Route path="/login" element={<div>login-ready</div>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('SettingsPage', () => {
  it('shows account, model, privacy, data overview, and delete sections', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => baseFetch(input, init) ?? jsonResponse({}, 404)));
    renderSettings();

    expect(await screen.findByRole('heading', { name: '账号与安全' })).toBeInTheDocument();
    const accountRegion = screen.getByRole('region', { name: '账号与安全' });
    expect(within(accountRegion).getByText('user@example.com')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '可用模型' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '隐私与数据边界' })).toBeInTheDocument();
    expect(screen.getByText(/当前版本不提供端到端加密/)).toBeInTheDocument();
    expect(screen.getByText(/系统模型和管理员授权模型使用部署方保存的凭据/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '删除账号' })).toBeInTheDocument();

    const dataRegion = screen.getByRole('region', { name: '数据与隐私' });
    expect(await within(dataRegion).findByText('12,345')).toBeInTheDocument();
    expect(within(dataRegion).getByText('¥0.4200')).toBeInTheDocument();
  });

  it('changes the password and clears conversation data after exact confirmation', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/auth/change-password' && init?.method === 'POST') {
        return jsonResponse({ message: '密码已修改。' });
      }
      if (url === '/api/account/clear-data' && init?.method === 'POST') {
        return jsonResponse({ result: { deletedThreadCount: 3, deletedNodeCount: 8, deletedSourceCount: 1 } });
      }
      return baseFetch(input, init) ?? jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderSettings();

    const accountRegion = await screen.findByRole('region', { name: '账号与安全' });
    await userEvent.type(within(accountRegion).getByLabelText('当前密码'), 'old-password-123');
    await userEvent.type(within(accountRegion).getByLabelText('新密码（至少 10 个字符）'), 'new-password-456');
    await userEvent.type(within(accountRegion).getByLabelText('确认新密码'), 'new-password-456');
    await userEvent.click(within(accountRegion).getByRole('button', { name: '修改密码' }));
    expect(await within(accountRegion).findByText('密码已修改。')).toBeInTheDocument();

    const dataRegion = screen.getByRole('region', { name: '数据与隐私' });
    await userEvent.type(within(dataRegion).getByLabelText('当前账号密码'), 'new-password-456');
    await userEvent.type(within(dataRegion).getByLabelText('输入“清空全部会话数据”确认'), '清空全部会话数据');
    await userEvent.click(within(dataRegion).getByRole('checkbox', { name: /我确认清空后无法恢复/ }));
    await userEvent.click(within(dataRegion).getByRole('button', { name: '确认清空全部会话数据' }));

    expect(await within(dataRegion).findByText(/已清空 3 个会话、8 个节点/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/account/clear-data',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ currentPassword: 'new-password-456', confirmText: '清空全部会话数据' })
      })
    );
  });

  it('deletes the account with re-authentication and returns to login', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/account' && init?.method === 'DELETE') {
        return jsonResponse({
          result: {
            deletedThreadCount: 3,
            deletedNodeCount: 8,
            deletedPersonalModelCount: 2,
            deletedGrantCount: 1
          }
        });
      }
      return baseFetch(input, init) ?? jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderSettings();

    const deleteRegion = await screen.findByRole('region', { name: '删除账号' });
    await userEvent.type(within(deleteRegion).getByLabelText('当前账号密码'), 'password-12345');
    await userEvent.type(within(deleteRegion).getByLabelText(/输入当前账号邮箱/), user.email);
    await userEvent.click(within(deleteRegion).getByRole('checkbox', { name: /我确认删除账号后无法恢复/ }));
    await userEvent.click(within(deleteRegion).getByRole('button', { name: '永久删除账号' }));

    expect(await screen.findByText('login-ready')).toBeInTheDocument();
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/account',
        expect.objectContaining({
          method: 'DELETE',
          body: JSON.stringify({ currentPassword: 'password-12345', confirmEmail: user.email })
        })
      );
    });
  });
});
