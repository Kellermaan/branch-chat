import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AvailableModel,
  ContextPreview,
  ModelRef,
  ModelSnapshot,
  NodeView,
  ThreadDetail,
  ThreadSummary,
  UserSettingsView
} from '@branch-chat/shared';
import { queryKeys } from '../../lib/query-keys';
import { ConversationWorkspace } from './ConversationWorkspace';

const threadId = '00000000-0000-4000-8000-000000000101';
const systemModel: AvailableModel = {
  modelId: '00000000-0000-4000-8000-000000000001',
  source: 'system',
  name: 'System Pro',
  providerModel: 'system-pro',
  contextWindow: 128000,
  maxOutput: 8192,
  inputPricePer1M: null,
  outputPricePer1M: null,
  keyMask: '****cret',
  hasKey: true,
  enabled: true
};
const userModel: AvailableModel = {
  modelId: '00000000-0000-4000-8000-000000000002',
  source: 'user',
  name: 'My Model',
  providerModel: 'my-model',
  contextWindow: 64000,
  maxOutput: 4096,
  inputPricePer1M: null,
  outputPricePer1M: null,
  keyMask: '****1234',
  hasKey: true,
  enabled: true,
  baseUrl: 'https://models.example.com/v1',
  version: 1
};

function snapshot(model: AvailableModel): ModelSnapshot {
  return {
    modelId: model.modelId,
    source: model.source,
    name: model.name,
    providerModel: model.providerModel,
    contextWindow: model.contextWindow,
    maxOutput: model.maxOutput,
    inputPricePer1M: model.inputPricePer1M,
    outputPricePer1M: model.outputPricePer1M
  };
}

function thread(nodes: NodeView[], generatingNodeId: string | null = null): ThreadSummary {
  return {
    id: threadId,
    title: 'Branch thread',
    nodeCount: nodes.length,
    generatingNodeId,
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
    version: 1
  };
}

function node(id: string, title: string, overrides: Partial<NodeView> = {}): NodeView {
  return {
    id,
    threadId,
    parentId: null,
    kind: 'message',
    title,
    question: `Question ${id}`,
    answer: `Answer ${id}`,
    status: 'completed',
    modelSnapshot: snapshot(systemModel),
    promptTokens: 120,
    completionTokens: 80,
    tokensEstimated: false,
    costEstimate: null,
    errorMessage: null,
    version: 1,
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
    startedAt: null,
    completedAt: '2026-12-16T00:01:00.000Z',
    sources: [],
    ...overrides
  };
}

function detail(nodes: NodeView[], generatingNodeId: string | null = null): ThreadDetail {
  return { thread: thread(nodes, generatingNodeId), nodes };
}

function previewFor(
  nodes: NodeView[],
  body: { sourceNodeIds?: string[]; parentId?: string | null; question: string; model: ModelRef }
): ContextPreview {
  const model = [systemModel, userModel].find(
    (item) => item.modelId === body.model.id && item.source === body.model.source
  ) ?? systemModel;
  const nodeMap = new Map(nodes.map((item) => [item.id, item]));
  const sourceIds = body.sourceNodeIds ?? [];
  const isMerge = sourceIds.length > 0;
  const includedIds = isMerge
    ? sourceIds
    : body.parentId
      ? [body.parentId]
      : [];
  return {
    threadId,
    mode: isMerge ? 'merge' : body.parentId ? 'message' : 'root',
    entries: isMerge
      ? [
          {
            kind: 'merge',
            nodeId: 'pending-merge',
            common: [],
            sources: sourceIds.map((sourceNodeId) => ({
              sourceNodeId,
              entries: [{ kind: 'node', nodeId: sourceNodeId }]
            }))
          }
        ]
      : includedIds.map((nodeId) => ({ kind: 'node', nodeId })),
    numberedNodes: includedIds.map((nodeId, index) => {
      const item = nodeMap.get(nodeId)!;
      return {
        number: index + 1,
        nodeId,
        title: item.title,
        kind: item.kind,
        question: item.question,
        answer: item.answer,
        status: item.status,
        modelSnapshot: item.modelSnapshot
      };
    }),
    commonNodeIds: [],
    sourceGroups: sourceIds.map((sourceNodeId) => ({
      sourceNodeId,
      sourceTitle: nodeMap.get(sourceNodeId)?.title ?? sourceNodeId,
      addedNodeCount: 1,
      entries: [{ kind: 'node', nodeId: sourceNodeId }]
    })),
    excludedSiblings: [],
    estimatedInputTokens: 2400,
    availableInputTokens: model.contextWindow - model.maxOutput,
    budgetRatio: 0.02,
    budgetStatus: 'normal',
    budgetMessage: '上下文充足。',
    model: snapshot(model),
    promptText: body.question,
    duplicateMerge: null,
    similarMerge: null,
    inclusionWarnings: []
  };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

interface ApiOptions {
  models?: AvailableModel[];
  settings?: UserSettingsView;
  createdNode?: NodeView;
  createdMerge?: NodeView;
}

function installApi(initialDetail: ThreadDetail, options: ApiOptions = {}) {
  const nodeRequests: Array<Record<string, unknown>> = [];
  const mergeRequests: Array<Record<string, unknown>> = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    if (url === '/api/models/available') {
      return jsonResponse({ models: options.models ?? [systemModel] });
    }
    if (url === '/api/models/settings') {
      return jsonResponse({ settings: options.settings ?? { defaultModel: null, lastModel: null } });
    }
    if (url.endsWith('/context/preview') && init?.method === 'POST') {
      return jsonResponse({
        preview: previewFor(initialDetail.nodes, body as Parameters<typeof previewFor>[1])
      });
    }
    if (url === `/api/threads/${threadId}`) {
      return jsonResponse(initialDetail);
    }
    if (url === `/api/threads/${threadId}/nodes` && init?.method === 'POST') {
      nodeRequests.push(body);
      const created = options.createdNode ?? node('created-root', 'New root', { status: 'generating', answer: '' });
      return jsonResponse({ node: created, job: {} }, 201);
    }
    if (url === `/api/threads/${threadId}/merges` && init?.method === 'POST') {
      mergeRequests.push(body);
      const created = options.createdMerge ?? node('created-merge', 'Merged result', {
        kind: 'merge',
        status: 'generating',
        answer: '',
        sources: [
          { nodeId: 'a', title: 'Branch A', position: 0, status: 'completed' },
          { nodeId: 'b', title: 'Branch B', position: 1, status: 'completed' }
        ]
      });
      return jsonResponse({ node: created, job: {} }, 201);
    }
    return jsonResponse({}, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, nodeRequests, mergeRequests };
}

function Harness({ initialDetail }: { initialDetail: ThreadDetail }) {
  const query = useQuery({
    queryKey: queryKeys.threads.detail(initialDetail.thread.id),
    queryFn: () => Promise.resolve(initialDetail),
    initialData: initialDetail,
    enabled: false
  });
  return <ConversationWorkspace detail={query.data} refetch={query.refetch} />;
}

function renderWorkspace(initialDetail: ThreadDetail) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <Harness initialDetail={initialDetail} />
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

describe('ConversationWorkspace', () => {
  it('shows the root composer for an empty thread and creates the first node', async () => {
    const empty = detail([]);
    const created = node('created-root', 'First question', { status: 'generating', answer: '' });
    const { nodeRequests } = installApi(empty, { createdNode: created });
    renderWorkspace(empty);

    expect(screen.queryByRole('button', { name: '新增根节点' })).not.toBeInTheDocument();
    const textarea = await screen.findByLabelText('问题');
    await userEvent.type(textarea, 'First question');
    await userEvent.click(screen.getByRole('button', { name: '提交提问' }));

    await waitFor(() => expect(nodeRequests).toHaveLength(1));
    expect(nodeRequests[0]).toEqual({
      parentId: null,
      question: 'First question',
      model: { id: systemModel.modelId, source: 'system' }
    });
    expect(await screen.findByRole('complementary', { name: '节点检查器' })).toHaveTextContent('First question');
    expect(document.querySelector('[data-node-id="created-root"]')).toBeInTheDocument();
  });

  it('adds an independent root node from an existing canvas', async () => {
    const root = node('root', 'Existing root');
    const current = detail([root]);
    const created = node('created-root-2', 'Second root', { status: 'generating', answer: '' });
    const { nodeRequests } = installApi(current, { createdNode: created });
    renderWorkspace(current);

    await userEvent.click(screen.getByRole('button', { name: '新增根节点' }));
    expect(await screen.findByRole('form', { name: '新增根节点输入区' })).toHaveTextContent('新增根节点');
    await userEvent.type(screen.getByLabelText('问题'), 'Second root question');
    await userEvent.click(screen.getByRole('button', { name: '提交提问' }));

    await waitFor(() => expect(nodeRequests).toHaveLength(1));
    expect(nodeRequests[0]).toEqual({
      parentId: null,
      question: 'Second root question',
      model: { id: systemModel.modelId, source: 'system' }
    });
    expect(await screen.findByRole('complementary', { name: '节点检查器' })).toHaveTextContent('Second root');
    expect(document.querySelector('[data-node-id="created-root-2"]')).toBeInTheDocument();
  });

  it('selects a node from the outline, switches to the canvas, and focuses it', async () => {
    const root = node('root', 'Root topic');
    const branch = node('a', 'Branch A', { parentId: 'root' });
    const current = detail([root, branch]);
    installApi(current);
    renderWorkspace(current);

    await userEvent.click(screen.getByRole('button', { name: '大纲' }));
    expect(screen.getByRole('region', { name: '会话大纲' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Branch A/ }));

    expect(screen.getByRole('button', { name: '画布' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() =>
      expect(document.querySelector('[data-node-id="a"]')).toHaveAttribute('data-visual-state', 'selected')
    );
  });

  it('opens continue composer with Enter and closes it with Escape', async () => {
    const root = node('root', 'Root topic');
    const current = detail([root]);
    installApi(current);
    renderWorkspace(current);

    await userEvent.click(screen.getByRole('button', { name: '大纲' }));
    await userEvent.click(screen.getByRole('button', { name: /^Root topic/ }));
    await screen.findByText('Root topic');
    fireEvent.keyDown(window, { key: 'Enter' });

    expect(await screen.findByRole('form', { name: '继续提问输入区' })).toBeInTheDocument();
    expect(screen.getByText(/继续提问 · 基于“Root topic”/)).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(screen.getAllByRole('form', { name: '继续提问输入区' })).toHaveLength(1);
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByRole('form', { name: '继续提问输入区' })).not.toBeInTheDocument()
    );
  });

  it('blocks new generation while generating but still allows inspection and navigation', async () => {
    const root = node('root', 'Completed root');
    const active = node('active', 'Generating branch', {
      parentId: 'root',
      status: 'generating',
      answer: 'partial'
    });
    const current = detail([root, active], active.id);
    installApi(current);
    renderWorkspace(current);

    expect(await screen.findByText('正在生成回答')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '大纲' }));
    await userEvent.click(screen.getByRole('button', { name: /^Completed root/ }));
    const flowNode = document.querySelector('.react-flow__node[data-id="root"]');
    expect(flowNode).not.toBeNull();
    fireEvent.doubleClick(flowNode!);

    const inspector = await screen.findByRole('complementary', { name: '节点检查器' });
    expect(inspector).toHaveTextContent('Completed root');
    expect(screen.getByRole('button', { name: '继续提问' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: '大纲' }));
    expect(screen.getByRole('region', { name: '会话大纲' })).toBeInTheDocument();
  });

  it('opens the merge panel from multi-selection and creates a merge node', async () => {
    const a = node('a', 'Branch A');
    const b = node('b', 'Branch B');
    const current = detail([a, b]);
    const { mergeRequests } = installApi(current);
    renderWorkspace(current);

    await userEvent.click(screen.getByRole('button', { name: '大纲' }));
    fireEvent.click(screen.getByRole('button', { name: /^Branch A/ }), { ctrlKey: true });
    fireEvent.click(screen.getByRole('button', { name: /^Branch B/ }), { ctrlKey: true });
    await userEvent.click(screen.getByRole('button', { name: '画布' }));

    expect(await screen.findByText('已选 2 个节点')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /合并提问/ }));
    expect(await screen.findByRole('dialog', { name: '合并 2 个来源并提问' })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('问题（必填）'), 'Compare A and B');
    await waitFor(() => expect(screen.getByRole('button', { name: '合并并提问' })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: '合并并提问' }));

    await waitFor(() => expect(mergeRequests).toHaveLength(1));
    expect(mergeRequests[0]).toEqual({
      sourceNodeIds: ['a', 'b'],
      question: 'Compare A and B',
      model: { id: systemModel.modelId, source: 'system' }
    });
    expect(await screen.findByRole('complementary', { name: '节点检查器' })).toHaveTextContent('Merged result');
  });

  it('prefers the saved default model in the composer', async () => {
    const empty = detail([]);
    installApi(empty, {
      models: [systemModel, userModel],
      settings: {
        defaultModel: { id: userModel.modelId, source: 'user' },
        lastModel: null
      }
    });
    renderWorkspace(empty);

    await waitFor(() =>
      expect(screen.getByLabelText('本次使用模型')).toHaveValue(`user:${userModel.modelId}`)
    );
  });
});
