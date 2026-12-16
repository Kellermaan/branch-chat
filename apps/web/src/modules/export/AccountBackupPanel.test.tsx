import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccountBackupPanel } from './AccountBackupPanel';

const backup = {
  version: 1,
  exportedAt: '2026-12-16T01:00:00.000Z',
  threads: [],
  nodes: [],
  settings: { defaultModel: null, lastModel: null },
  personalModels: []
};

const preview = {
  version: 1 as const,
  exportedAt: backup.exportedAt,
  threadCount: 2,
  nodeCount: 5,
  mergeNodeCount: 1,
  sourceLinkCount: 2,
  personalModelCount: 1,
  interruptedGeneratingNodeCount: 0,
  settings: backup.settings,
  warnings: []
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function renderPanel(online = true) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AccountBackupPanel online={online} />
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('AccountBackupPanel', () => {
  it('exports a sanitized account backup download', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === '/api/account/backup') {
        return jsonResponse({
          filename: '账号数据-账号备份-全部会话-2026-12-16.json',
          content: JSON.stringify(backup),
          mimeType: 'application/json; charset=utf-8'
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: vi.fn(() => 'blob:backup'),
      revokeObjectURL: vi.fn()
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    renderPanel();

    await userEvent.click(screen.getByRole('button', { name: '导出账号备份' }));
    expect(await screen.findByText('账号数据 JSON 备份已下载。')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/account/backup', expect.objectContaining({ method: 'GET' }));
  });

  it('validates a selected backup before requiring password confirmation and replacement', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/account/backup/preview') {
        return jsonResponse({ preview });
      }
      if (url === '/api/account/backup/import') {
        return jsonResponse({ result: { ...preview, importedAt: '2026-12-16T02:00:00.000Z' } });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderPanel();

    const file = new File([JSON.stringify(backup)], 'backup.json', { type: 'application/json' });
    await userEvent.upload(screen.getByLabelText('选择备份文件'), file);
    expect(await screen.findByText('导入预览')).toBeInTheDocument();
    expect(screen.getByText('个人模型元数据')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认替换当前账号数据' })).toBeDisabled();

    await userEvent.type(screen.getByLabelText(/当前账号密码/), 'password-12345');
    await userEvent.click(screen.getByRole('checkbox', { name: /我确认用此备份替换/ }));
    await userEvent.click(screen.getByRole('button', { name: '确认替换当前账号数据' }));

    expect(await screen.findByText(/已恢复 2 个会话、5 个节点/)).toBeInTheDocument();
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/account/backup/import',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            backup,
            currentPassword: 'password-12345',
            confirmReplace: true
          })
        })
      );
    });
  });

  it('rejects malformed JSON locally without calling the preview API', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({}, 500));
    vi.stubGlobal('fetch', fetchMock);
    renderPanel();

    const file = new File(['{not-json'], 'broken.json', { type: 'application/json' });
    await userEvent.upload(screen.getByLabelText('选择备份文件'), file);

    expect(await screen.findByText(/文件不是有效的 JSON/)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('disables backup actions while offline', () => {
    renderPanel(false);

    expect(screen.getByRole('button', { name: '导出账号备份' })).toBeDisabled();
    expect(screen.getByLabelText('选择备份文件')).toBeDisabled();
    expect(screen.getByText(/当前离线/)).toBeInTheDocument();
  });
});
