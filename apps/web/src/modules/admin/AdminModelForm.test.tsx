import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AdminModelView } from '@branch-chat/shared';
import { AdminModelForm } from './AdminModelForm';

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

function renderForm(options: {
  editing?: AdminModelView | null;
  online?: boolean;
  onSaved?: (saved: AdminModelView) => void;
  onConflictRefresh?: () => void;
} = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AdminModelForm
        model={options.editing ?? null}
        online={options.online ?? true}
        onSaved={options.onSaved ?? vi.fn()}
        onCancel={vi.fn()}
        onConflictRefresh={options.onConflictRefresh ?? vi.fn()}
      />
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('AdminModelForm', () => {
  it('creates a system model with credentials and validates dimensions', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return jsonResponse({ model: { ...model, source: 'system', grants: [] } }, 201);
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    const onSaved = vi.fn();
    renderForm({ onSaved });

    await userEvent.type(screen.getByLabelText('显示名称'), 'System Model');
    await userEvent.type(screen.getByLabelText('服务地址'), 'https://api.example.com/v1');
    await userEvent.type(screen.getByLabelText('模型名'), 'system-chat');
    await userEvent.clear(screen.getByLabelText('上下文窗口'));
    await userEvent.type(screen.getByLabelText('上下文窗口'), '8000');
    await userEvent.clear(screen.getByLabelText('最大输出'));
    await userEvent.type(screen.getByLabelText('最大输出'), '9000');
    await userEvent.type(screen.getByLabelText('模型密钥'), 'sk-secret');
    await userEvent.type(screen.getByLabelText(/当前管理员密码/), 'admin-password-123');
    await userEvent.click(screen.getByRole('button', { name: '创建模型' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('最大输出必须小于上下文窗口');
    expect(fetchMock).not.toHaveBeenCalled();

    await userEvent.clear(screen.getByLabelText('最大输出'));
    await userEvent.type(screen.getByLabelText('最大输出'), '2048');
    await userEvent.click(screen.getByRole('button', { name: '创建模型' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/admin/models',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          name: 'System Model',
          baseUrl: 'https://api.example.com/v1',
          providerModel: 'system-chat',
          contextWindow: 8000,
          maxOutput: 2048,
          inputPricePer1M: null,
          outputPricePer1M: null,
          enabled: true,
          source: 'system',
          apiKey: 'sk-secret',
          currentPassword: 'admin-password-123'
        })
      })
    );
  });

  it('requires re-authentication before rotating a saved key', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      jsonResponse({ model: { ...model, version: 2 } })
    );
    vi.stubGlobal('fetch', fetchMock);
    renderForm({ editing: model });

    await userEvent.type(screen.getByLabelText(/模型密钥/), 'sk-new-secret');
    await userEvent.click(screen.getByRole('button', { name: '保存修改' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('替换密钥需要重新输入当前管理员密码');

    await userEvent.type(screen.getByLabelText(/当前管理员密码/), 'admin-password-123');
    await userEvent.click(screen.getByRole('button', { name: '保存修改' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      `/api/admin/models/${model.modelId}`,
      expect.objectContaining({ method: 'PATCH' })
    ));
    const init = fetchMock.mock.calls[0]?.[1];
    expect(JSON.parse(String(init?.body))).toMatchObject({
      version: 1,
      apiKey: 'sk-new-secret',
      currentPassword: 'admin-password-123'
    });
  });

  it('keeps drafts editable while offline and blocks saving', async () => {
    renderForm({ online: false });

    expect(screen.getByText(/当前离线/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '创建模型' })).toBeDisabled();
    await userEvent.type(screen.getByLabelText('显示名称'), 'Draft Model');
    expect(screen.getByLabelText('显示名称')).toHaveValue('Draft Model');
  });

  it('offers a catalog refresh after a version conflict', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({
      error: { code: 'VERSION_CONFLICT', message: '模型配置已在其他位置更新，请刷新后重试。' }
    }, 409)));
    const onConflictRefresh = vi.fn();
    renderForm({ editing: model, onConflictRefresh });

    await userEvent.click(screen.getByRole('button', { name: '保存修改' }));
    expect(await screen.findByText('模型配置已在其他位置更新，请刷新后重试。')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '刷新模型目录' }));
    expect(onConflictRefresh).toHaveBeenCalled();
  });
});
