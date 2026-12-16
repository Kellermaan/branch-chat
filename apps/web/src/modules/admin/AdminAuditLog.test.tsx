import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminAuditLog } from './AdminAuditLog';
import type { AdminAuditLog as AuditLogEntry } from './admin-api';

const safeLog: AuditLogEntry = {
  id: '00000000-0000-4000-8000-000000000901',
  actorUserId: '00000000-0000-4000-8000-000000000002',
  action: 'model.create',
  targetType: 'model',
  targetId: '00000000-0000-4000-8000-000000000401',
  metadata: {
    name: 'Granted Model',
    source: 'admin_granted',
    enabled: true,
    grantCount: 2
  },
  createdAt: '2026-12-16T00:00:00.000Z'
};

const secretLog: AuditLogEntry = {
  ...safeLog,
  id: '00000000-0000-4000-8000-000000000902',
  action: 'model.update',
  metadata: {
    name: 'Safe Name',
    prompt: 'private conversation content',
    apiKey: 'sk-secret-value',
    userModelKey: 'user-private-key',
    content: 'private node answer'
  }
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function renderAuditLog(options: {
  online?: boolean;
  response?: () => Promise<Response>;
} = {}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    if (String(input) === '/api/admin/audit-logs?limit=100') {
      return options.response ? options.response() : jsonResponse({ logs: [safeLog] });
    }
    return jsonResponse({}, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AdminAuditLog online={options.online ?? true} />
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('AdminAuditLog', () => {
  it('renders administrator actions with whitelisted metadata only', async () => {
    renderAuditLog({ response: async () => jsonResponse({ logs: [safeLog, secretLog] }) });

    expect(await screen.findByText('创建模型')).toBeInTheDocument();
    expect(screen.getByText('更新模型')).toBeInTheDocument();
    expect(screen.getByText('模型：Granted Model')).toBeInTheDocument();
    expect(screen.getByText('来源：管理员授权')).toBeInTheDocument();
    expect(screen.getByText('状态：已启用')).toBeInTheDocument();
    expect(screen.getByText('授权用户：2 位')).toBeInTheDocument();
    expect(screen.getByText('模型：Safe Name')).toBeInTheDocument();
    expect(screen.queryByText(/private conversation content/)).not.toBeInTheDocument();
    expect(screen.queryByText(/sk-secret-value/)).not.toBeInTheDocument();
    expect(screen.queryByText(/user-private-key/)).not.toBeInTheDocument();
    expect(screen.queryByText(/private node answer/)).not.toBeInTheDocument();
  });

  it('shows loading and empty states', async () => {
    let resolveLogs: (response: Response) => void = () => undefined;
    const pending = new Promise<Response>((resolve) => {
      resolveLogs = resolve;
    });
    renderAuditLog({ response: () => pending });

    expect(await screen.findByText('正在加载审计记录…')).toBeInTheDocument();
    resolveLogs(jsonResponse({ logs: [] }));
    expect(await screen.findByText('暂无管理员操作记录。')).toBeInTheDocument();
  });

  it('shows an error state and retries the audit request', async () => {
    let attempts = 0;
    renderAuditLog({
      response: async () => {
        attempts += 1;
        return attempts === 1 ? jsonResponse({}, 500) : jsonResponse({ logs: [safeLog] });
      }
    });

    expect(await screen.findByText('请求失败，请稍后重试。')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByText('创建模型')).toBeInTheDocument();
    expect(attempts).toBe(2);
  });

  it('blocks refresh while offline and preserves loaded audit rows', async () => {
    renderAuditLog({ online: false });

    expect(await screen.findByText(/当前离线，无法刷新审计记录/)).toBeInTheDocument();
    expect(await screen.findByText('创建模型')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: '刷新' })).toBeDisabled());
  });
});
