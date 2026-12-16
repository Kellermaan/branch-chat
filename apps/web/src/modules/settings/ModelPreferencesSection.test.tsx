import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AvailableModel } from '@branch-chat/shared';
import { ModelPreferencesSection } from './ModelPreferencesSection';

const systemModel: AvailableModel = {
  modelId: '00000000-0000-4000-8000-000000000301',
  source: 'system',
  name: 'System Model',
  providerModel: 'system-chat',
  contextWindow: 128000,
  maxOutput: 4096,
  inputPricePer1M: null,
  outputPricePer1M: null,
  keyMask: 'sk-****1111',
  hasKey: true,
  enabled: true
};

const grantedModel: AvailableModel = {
  ...systemModel,
  modelId: '00000000-0000-4000-8000-000000000302',
  source: 'admin_granted',
  name: 'Granted Model',
  providerModel: 'granted-chat',
  keyMask: 'sk-****2222'
};

const personalModel: AvailableModel = {
  ...systemModel,
  modelId: '00000000-0000-4000-8000-000000000303',
  source: 'user',
  name: 'Personal Model',
  providerModel: 'personal-chat',
  keyMask: 'sk-****3333'
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function renderSection(online = true) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ModelPreferencesSection online={online} />
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('ModelPreferencesSection', () => {
  it('lists all model sources and saves a different default model', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/models/available') {
        return jsonResponse({ models: [systemModel, grantedModel, personalModel] });
      }
      if (url === '/api/models/settings' && init?.method === 'PATCH') {
        return jsonResponse({
          settings: {
            defaultModel: { id: personalModel.modelId, source: 'user' },
            lastModel: null
          }
        });
      }
      if (url === '/api/models/settings') {
        return jsonResponse({
          settings: {
            defaultModel: { id: systemModel.modelId, source: 'system' },
            lastModel: null
          }
        });
      }
      if (url === '/api/models/personal') {
        return jsonResponse({ models: [] });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderSection();

    expect(await screen.findByText('System Model')).toBeInTheDocument();
    const availableRegion = screen.getByRole('region', { name: '可用模型' });
    expect(within(availableRegion).getByRole('heading', { name: '系统提供' })).toBeInTheDocument();
    expect(within(availableRegion).getByRole('heading', { name: '管理员授权' })).toBeInTheDocument();
    expect(within(availableRegion).getByRole('heading', { name: '我的模型' })).toBeInTheDocument();

    const select = await screen.findByRole('combobox', { name: '默认模型' });
    await userEvent.selectOptions(select, `user:${personalModel.modelId}`);
    await userEvent.click(screen.getByRole('button', { name: '保存默认模型' }));

    expect(await screen.findByText('默认模型已保存。')).toBeInTheDocument();
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/models/settings',
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({ defaultModel: { id: personalModel.modelId, source: 'user' } })
        })
      );
    });
  });

  it('disables model preference writes while offline', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/api/models/available') {
          return jsonResponse({ models: [systemModel] });
        }
        if (url === '/api/models/settings') {
          return jsonResponse({
            settings: {
              defaultModel: { id: systemModel.modelId, source: 'system' },
              lastModel: null
            }
          });
        }
        if (url === '/api/models/personal') {
          return jsonResponse({ models: [] });
        }
        return jsonResponse({}, 404);
      })
    );
    renderSection(false);

    expect(await screen.findByText(/当前离线/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '保存默认模型' })).toBeDisabled();
  });
});
