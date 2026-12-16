import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UserModelConfigView } from '@branch-chat/shared';
import { PersonalModelsPanel } from './PersonalModelsPanel';

const personalModel: UserModelConfigView = {
  modelId: '00000000-0000-4000-8000-000000000301',
  source: 'user',
  name: 'Personal Model',
  providerModel: 'personal-chat',
  contextWindow: 32000,
  maxOutput: 4096,
  inputPricePer1M: null,
  outputPricePer1M: null,
  keyMask: 'sk-****3333',
  hasKey: true,
  baseUrl: 'https://models.example.com/v1',
  enabled: true,
  version: 2
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function renderPanel() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <PersonalModelsPanel />
    </QueryClientProvider>
  );
}

afterEach(() => {
  act(() => {
    window.dispatchEvent(new Event('online'));
  });
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('PersonalModelsPanel', () => {
  it('disables personal model mutations while offline', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ models: [personalModel] })));
    renderPanel();

    expect(await screen.findByText('Personal Model')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '添加自有模型' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '停用 Personal Model' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '测试 Personal Model 连接' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '编辑 Personal Model' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '删除 Personal Model' })).toBeDisabled();
  });

  it('keeps a model draft and blocks saving when the connection drops', async () => {
    let online = true;
    vi.spyOn(window.navigator, 'onLine', 'get').mockImplementation(() => online);
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ models: [] })));
    renderPanel();

    await userEvent.click(screen.getByRole('button', { name: '添加自有模型' }));
    await userEvent.type(screen.getByLabelText('显示名称'), 'Draft model');
    online = false;
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });

    expect(await screen.findByText(/当前离线，无法测试连接或保存模型/)).toBeInTheDocument();
    expect(screen.getByLabelText('显示名称')).toHaveValue('Draft model');
    expect(screen.getByRole('button', { name: '测试连接' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '保存模型' })).toBeDisabled();
  });

  it('keeps the delete confirmation password and blocks deletion while offline', async () => {
    let online = true;
    vi.spyOn(window.navigator, 'onLine', 'get').mockImplementation(() => online);
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ models: [personalModel] })));
    renderPanel();

    await userEvent.click(await screen.findByRole('button', { name: '删除 Personal Model' }));
    const password = screen.getByLabelText('输入当前账号密码确认');
    await userEvent.type(password, 'secret-password');
    online = false;
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });

    expect(await screen.findByText(/当前离线，无法删除模型/)).toBeInTheDocument();
    expect(password).toHaveValue('secret-password');
    expect(screen.getByRole('button', { name: '确认删除' })).toBeDisabled();
  });
});
