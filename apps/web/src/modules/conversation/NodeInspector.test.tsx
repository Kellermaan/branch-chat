import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AvailableModel, NodeView } from '@branch-chat/shared';
import { NodeInspector, type NodeInspectorProps } from './NodeInspector';

const threadId = '00000000-0000-4000-8000-000000000101';

const model: AvailableModel = {
  modelId: '00000000-0000-4000-8000-000000000001',
  source: 'system',
  name: 'System Pro',
  providerModel: 'system-pro',
  contextWindow: 128000,
  maxOutput: 8192,
  inputPricePer1M: 2,
  outputPricePer1M: 6,
  keyMask: '****cret',
  hasKey: true,
  enabled: true
};

function node(overrides: Partial<NodeView> = {}): NodeView {
  return {
    id: '00000000-0000-4000-8000-000000000201',
    threadId,
    parentId: null,
    kind: 'message',
    title: 'Root node',
    question: 'What is a branch?',
    answer: 'Hello **world**\n\n<script>alert(1)</script>',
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
    promptTokens: 120,
    completionTokens: 80,
    tokensEstimated: false,
    costEstimate: 0.00072,
    errorMessage: null,
    version: 3,
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
    startedAt: '2026-12-16T00:00:00.000Z',
    completedAt: '2026-12-16T00:01:00.000Z',
    sources: [],
    ...overrides
  };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function renderInspector(
  nodeOverrides: Partial<NodeView> = {},
  propOverrides: Partial<NodeInspectorProps> = {}
) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const props: NodeInspectorProps = {
    threadId,
    node: node(nodeOverrides),
    availableModels: [model],
    preferredModel: { id: model.modelId, source: 'system' },
    generating: false,
    online: true,
    onClose: vi.fn(),
    onContinue: vi.fn(),
    onOpenNode: vi.fn(),
    onRefresh: vi.fn(async () => undefined),
    onDeleted: vi.fn(),
    ...propOverrides
  };
  const result = render(
    <QueryClientProvider client={queryClient}>
      <NodeInspector {...props} />
    </QueryClientProvider>
  );
  return { ...result, props, queryClient };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('NodeInspector', () => {
  it('renders sanitized markdown, model snapshot, and actual usage labels', () => {
    renderInspector();

    expect(screen.getByText('world')).toBeInTheDocument();
    expect(document.querySelector('.conversation-markdown script')).toBeNull();
    expect(screen.getByText('System Pro')).toBeInTheDocument();
    expect(screen.getByText('120 tokens')).toBeInTheDocument();
    expect(screen.getByText(/token 用量来自模型服务返回的实际值/)).toBeInTheDocument();
    expect(screen.getByText('¥0.000720')).toBeInTheDocument();
  });

  it('renames a node with its current version', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ node: node({ title: 'Renamed node', version: 4 }) })
    );
    vi.stubGlobal('fetch', fetchMock);
    renderInspector();

    await userEvent.click(screen.getByRole('button', { name: '重命名节点' }));
    const input = screen.getByLabelText('节点标题');
    await userEvent.clear(input);
    await userEvent.type(input, 'Renamed node');
    await userEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/threads/${threadId}/nodes/${node().id}`,
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({ title: 'Renamed node', version: 3 })
        })
      );
    });
  });

  it('asks for subtree confirmation before deleting a non-leaf node', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/delete-preview')) {
        return jsonResponse({
          preview: {
            nodeId: node().id,
            title: 'Root node',
            descendantCount: 2,
            nodeCount: 3,
            nodeIds: ['a', 'b', 'c'],
            nodes: [
              { id: node().id, title: 'Root node', kind: 'message', status: 'completed' },
              { id: 'b', title: 'Child branch', kind: 'message', status: 'completed' },
              { id: 'c', title: 'Merged answer', kind: 'merge', status: 'completed' }
            ],
            includesLongAnswer: true
          }
        });
      }
      if (init?.method === 'DELETE') {
        return jsonResponse({ deletedNodeIds: ['a', 'b', 'c'], deletedNodeCount: 3 });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    const { props } = renderInspector();

    await userEvent.click(screen.getByRole('button', { name: /删除节点/ }));
    const dialog = await screen.findByRole('dialog', { name: '删除节点' });
    expect(dialog).toHaveTextContent('将一并删除 2 个后代节点，共 3 个节点。');
    expect(dialog).toHaveTextContent('Child branch');
    expect(dialog).toHaveTextContent('该节点包含较长回答内容');

    await userEvent.click(screen.getByRole('button', { name: `确认删除节点 ${node().title}` }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/threads/${threadId}/nodes/${node().id}`,
        expect.objectContaining({
          method: 'DELETE',
          body: JSON.stringify({ version: 3, confirmSubtree: true })
        })
      );
    });
    expect(props.onDeleted).toHaveBeenCalledWith(node().id);
  });

  it('retries a stopped node in place with the original model by default', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        node: node({ status: 'generating', answer: '', version: 4 }),
        job: {
          id: '00000000-0000-4000-8000-000000000901',
          nodeId: node().id,
          status: 'queued',
          partialAnswer: '',
          errorMessage: null,
          createdAt: '2026-12-16T00:02:00.000Z',
          startedAt: null,
          finishedAt: null
        }
      })
    );
    vi.stubGlobal('fetch', fetchMock);
    renderInspector({ status: 'stopped', answer: 'partial', completedAt: null });

    await userEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(screen.getByText(/重试会重新调用模型/)).toBeInTheDocument();
    expect(screen.getByLabelText('重试模型')).toHaveValue(`system:${model.modelId}`);
    await userEvent.click(screen.getByRole('button', { name: '确认重试' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/threads/${threadId}/nodes/${node().id}/retry`,
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ model: { id: model.modelId, source: 'system' }, version: 3 })
        })
      );
    });
  });

  it('stops a generating node', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        node: node({ status: 'stopped', answer: 'partial', version: 4 }),
        job: {
          id: '00000000-0000-4000-8000-000000000901',
          nodeId: node().id,
          status: 'stopped',
          partialAnswer: 'partial',
          errorMessage: null,
          createdAt: '2026-12-16T00:00:00.000Z',
          startedAt: '2026-12-16T00:00:01.000Z',
          finishedAt: '2026-12-16T00:00:02.000Z'
        }
      })
    );
    vi.stubGlobal('fetch', fetchMock);
    renderInspector({ status: 'generating', answer: '', completedAt: null });

    expect(screen.getByRole('button', { name: /删除节点/ })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: '停止生成' }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/threads/${threadId}/nodes/${node().id}/stop`,
        expect.objectContaining({ method: 'POST' })
      );
    });
  });

  it('shows a refresh prompt on version conflict instead of overwriting', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(
        { error: { code: 'VERSION_CONFLICT', message: '节点已在其他位置更新，请刷新后重试。' } },
        409
      )
    );
    vi.stubGlobal('fetch', fetchMock);
    const { props } = renderInspector();

    await userEvent.click(screen.getByRole('button', { name: '重命名节点' }));
    await userEvent.clear(screen.getByLabelText('节点标题'));
    await userEvent.type(screen.getByLabelText('节点标题'), 'New title');
    await userEvent.click(screen.getByRole('button', { name: '保存' }));

    expect(await screen.findByText(/该节点已在其他设备更新，请刷新后重试。/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /刷新会话/ }));
    expect(props.onRefresh).toHaveBeenCalledTimes(1);
  });

  it('mounts export actions for completed nodes and disables them while generating', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        preview: {
          nodeId: node().id,
          scope: 'context',
          nodeCount: 1,
          model: node().modelSnapshot,
          estimatedInputTokens: 100,
          availableInputTokens: 119808,
          budgetRatio: 0.001,
          budgetStatus: 'normal',
          budgetMessage: '预算充足。',
          maxCostEstimate: 0.01
        }
      })
    );
    vi.stubGlobal('fetch', fetchMock);
    renderInspector();

    expect(screen.getByRole('heading', { name: '导出与总结' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /导出当前上下文/ })).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: /生成模型总结/ }));
    expect(await screen.findByText('预算充足。')).toBeInTheDocument();
    expect(screen.getByLabelText('总结使用模型')).toHaveValue(`system:${model.modelId}`);

    cleanup();
    renderInspector({ status: 'generating', answer: '', completedAt: null });
    expect(screen.getByText(/当前节点尚未完成/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /导出当前上下文/ })).toBeDisabled();
  });

  it('blocks node mutations while offline and preserves the inspector state', async () => {
    renderInspector({ status: 'stopped', answer: 'partial', completedAt: null }, { online: false });

    expect(screen.getByText(/当前离线，无法修改、停止、重试或删除节点/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重命名节点' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /删除节点/ })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(screen.getByRole('button', { name: '确认重试' })).toBeDisabled();
  });

  it('keeps a node rename draft and blocks saving when connectivity drops', async () => {
    const { rerender, props, queryClient } = renderInspector();
    await userEvent.click(screen.getByRole('button', { name: '重命名节点' }));
    const input = screen.getByLabelText('节点标题');
    await userEvent.clear(input);
    await userEvent.type(input, 'Offline draft');

    rerender(
      <QueryClientProvider client={queryClient}>
        <NodeInspector {...props} online={false} />
      </QueryClientProvider>
    );

    expect(await screen.findByText(/当前离线，无法修改、停止、重试或删除节点/)).toBeInTheDocument();
    expect(input).toHaveValue('Offline draft');
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled();
  });

  it('blocks an already-open delete confirmation when connectivity drops', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({
        preview: {
          nodeId: node().id,
          title: 'Root node',
          descendantCount: 0,
          nodeCount: 1,
          nodeIds: [node().id],
          nodes: [{ id: node().id, title: 'Root node', kind: 'message', status: 'completed' }],
          includesLongAnswer: false
        }
      }))
    );
    const { rerender, props, queryClient } = renderInspector();
    await userEvent.click(screen.getByRole('button', { name: /删除节点/ }));
    await screen.findByRole('dialog', { name: '删除节点' });

    rerender(
      <QueryClientProvider client={queryClient}>
        <NodeInspector {...props} online={false} />
      </QueryClientProvider>
    );

    expect(await screen.findByText('当前离线，无法删除节点。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `确认删除节点 ${node().title}` })).toBeDisabled();
  });
});
