import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AvailableModel, NodeView, SummaryResult } from '@branch-chat/shared';
import { NodeExportPanel } from './NodeExportPanel';

const model: AvailableModel = {
  modelId: '00000000-0000-4000-8000-000000000001',
  source: 'system',
  name: 'System Model',
  providerModel: 'system-model',
  contextWindow: 32000,
  maxOutput: 4096,
  inputPricePer1M: 1,
  outputPricePer1M: 2,
  keyMask: '****test',
  hasKey: true,
  enabled: true
};

const completedNode: NodeView = {
  id: '00000000-0000-4000-8000-000000000201',
  threadId: '00000000-0000-4000-8000-000000000101',
  parentId: null,
  kind: 'message',
  title: 'Root node',
  question: 'What is Branch Chat?',
  answer: 'A branching conversation canvas.',
  status: 'completed',
  modelSnapshot: {
    modelId: model.modelId,
    source: model.source,
    name: model.name,
    providerModel: model.providerModel,
    contextWindow: model.contextWindow,
    maxOutput: model.maxOutput,
    inputPricePer1M: model.inputPricePer1M,
    outputPricePer1M: model.outputPricePer1M
  },
  promptTokens: 10,
  completionTokens: 20,
  tokensEstimated: false,
  costEstimate: 0.00005,
  errorMessage: null,
  version: 1,
  createdAt: '2026-12-16T01:00:00.000Z',
  updatedAt: '2026-12-16T01:01:00.000Z',
  startedAt: '2026-12-16T01:00:00.000Z',
  completedAt: '2026-12-16T01:01:00.000Z',
  sources: []
};

const summaryResult: SummaryResult = {
  filename: 'Export-模型总结-Root node-2026-12-16.md',
  markdown: '## 主题\n\nBranch Chat [1]',
  model: completedNode.modelSnapshot,
  promptTokens: 20,
  completionTokens: 10,
  tokensEstimated: false,
  costEstimate: 0.00004
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function renderPanel(
  node: NodeView = completedNode,
  online = true,
  preferredModel = { id: model.modelId, source: model.source }
) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <NodeExportPanel
        threadId={node.threadId}
        node={node}
        availableModels={[model]}
        preferredModel={preferredModel}
        online={online}
      />
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('NodeExportPanel', () => {
  it('downloads the current context and subtree Markdown', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/export/context')) {
        return jsonResponse({ filename: 'context.md', content: '# Context', mimeType: 'text/markdown' });
      }
      if (url.endsWith('/export/subtree')) {
        return jsonResponse({ filename: 'subtree.md', content: '# Subtree', mimeType: 'text/markdown' });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: vi.fn(() => 'blob:export'),
      revokeObjectURL: vi.fn()
    });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    renderPanel();

    await userEvent.click(screen.getByRole('button', { name: /导出当前上下文/ }));
    expect(await screen.findByText('当前上下文 Markdown 已下载。')).toBeInTheDocument();
    expect(clickSpy).toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: /导出子树/ }));
    expect(await screen.findByText('子树 Markdown 已下载。')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/threads/${completedNode.threadId}/nodes/${completedNode.id}/export/context`,
      expect.objectContaining({ method: 'GET' })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/threads/${completedNode.threadId}/nodes/${completedNode.id}/export/subtree`,
      expect.objectContaining({ method: 'GET' })
    );
  });

  it('previews, confirms, and downloads a model summary without writing to the canvas', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/summaries/preview')) {
        return jsonResponse({
          preview: {
            nodeId: completedNode.id,
            scope: 'context',
            nodeCount: 1,
            model: completedNode.modelSnapshot,
            estimatedInputTokens: 100,
            availableInputTokens: 27904,
            budgetRatio: 0.0036,
            budgetStatus: 'normal',
            budgetMessage: '预算充足。',
            maxCostEstimate: 0.01
          }
        });
      }
      if (url.endsWith('/summaries')) {
        return jsonResponse(summaryResult);
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: vi.fn(() => 'blob:summary'),
      revokeObjectURL: vi.fn()
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    renderPanel();

    await userEvent.click(screen.getByRole('button', { name: /生成模型总结/ }));
    expect(await screen.findByText('预算充足。')).toBeInTheDocument();
    expect(screen.getByText('调用前提示：将调用所选模型并可能产生费用。本次最多估算 ¥0.0100。')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: '确认生成总结' }));
    expect(await screen.findByText('总结预览')).toBeInTheDocument();
    expect(screen.getByText(/不会写入画布/)).toBeInTheDocument();
    expect(screen.getByText(/## 主题/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /下载总结/ }));
    expect(await screen.findByText('模型总结 Markdown 已下载。')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/threads/${completedNode.threadId}/summaries`,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ nodeId: completedNode.id, scope: 'context', model: { id: model.modelId, source: 'system' } })
      })
    );
  });

  it('blocks summary generation when the context budget is exceeded', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({
          preview: {
            nodeId: completedNode.id,
            scope: 'context',
            nodeCount: 1,
            model: completedNode.modelSnapshot,
            estimatedInputTokens: 30000,
            availableInputTokens: 27904,
            budgetRatio: 1.075,
            budgetStatus: 'blocked',
            budgetMessage: '超过可用输入预算。',
            maxCostEstimate: null
          }
        })
      )
    );
    renderPanel();

    await userEvent.click(screen.getByRole('button', { name: /生成模型总结/ }));
    expect(await screen.findByText('超过可用输入预算。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认生成总结' })).toBeDisabled();
  });

  it('falls back to the node model when the preferred model is unavailable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({
          preview: {
            nodeId: completedNode.id,
            scope: 'context',
            nodeCount: 1,
            model: completedNode.modelSnapshot,
            estimatedInputTokens: 100,
            availableInputTokens: 27904,
            budgetRatio: 0.0036,
            budgetStatus: 'normal',
            budgetMessage: '预算充足。',
            maxCostEstimate: 0.01
          }
        })
      )
    );
    renderPanel(completedNode, true, {
      id: '00000000-0000-4000-8000-000000000099',
      source: 'user'
    });

    await userEvent.click(screen.getByRole('button', { name: /生成模型总结/ }));
    expect(await screen.findByText('预算充足。')).toBeInTheDocument();
    expect(screen.getByLabelText('总结使用模型')).toHaveValue(`system:${model.modelId}`);
  });

  it('disables export actions for unfinished nodes', () => {
    renderPanel({ ...completedNode, status: 'generating' });

    expect(screen.getByText(/当前节点尚未完成/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /导出当前上下文/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /导出子树/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /生成模型总结/ })).toBeDisabled();
  });
});
