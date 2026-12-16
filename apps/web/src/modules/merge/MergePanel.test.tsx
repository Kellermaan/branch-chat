import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AvailableModel,
  ContextPreview,
  ModelRef,
  ModelSnapshot,
  NodeView
} from '@branch-chat/shared';
import { MergePanel, type MergePanelProps } from './MergePanel';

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

const defaultModelRef: ModelRef = { id: systemModel.modelId, source: systemModel.source };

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
    promptTokens: null,
    completionTokens: null,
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

function previewFor(
  sourceIds: string[],
  selectedModel: AvailableModel,
  nodes: NodeView[],
  overrides: Partial<ContextPreview> = {}
): ContextPreview {
  const nodeMap = new Map(nodes.map((item) => [item.id, item]));
  return {
    threadId,
    mode: 'merge',
    entries: [
      {
        kind: 'merge',
        nodeId: 'pending-merge',
        common: [],
        sources: sourceIds.map((sourceNodeId) => ({
          sourceNodeId,
          entries: [{ kind: 'node', nodeId: sourceNodeId }]
        }))
      }
    ],
    numberedNodes: sourceIds.map((nodeId, index) => {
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
    availableInputTokens: 119808,
    budgetRatio: 0.02,
    budgetStatus: 'normal',
    budgetMessage: '上下文充足。',
    model: snapshot(selectedModel),
    promptText: '合并上下文',
    duplicateMerge: null,
    similarMerge: null,
    inclusionWarnings: [],
    ...overrides
  };
}

const createdNode = node('merged-node', 'Compare branches', {
  kind: 'merge',
  status: 'generating',
  answer: '',
  sources: [
    { nodeId: 'a', title: 'Branch A', position: 0, status: 'completed' },
    { nodeId: 'b', title: 'Branch B', position: 1, status: 'completed' }
  ]
});

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

interface RequestBody {
  sourceNodeIds: string[];
  question: string;
  model: ModelRef;
  allowDuplicate?: boolean;
}

function createFetchMock({
  nodes,
  previewOverrides,
  mergeHandler
}: {
  nodes: NodeView[];
  previewOverrides?: (body: RequestBody) => Partial<ContextPreview>;
  mergeHandler?: (body: RequestBody) => Response;
}) {
  const previewRequests: RequestBody[] = [];
  const mergeRequests: RequestBody[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? (JSON.parse(String(init.body)) as RequestBody) : null;
    if (url.endsWith('/context/preview') && body) {
      previewRequests.push(body);
      const selectedModel =
        [systemModel, userModel].find(
          (model) => model.modelId === body.model.id && model.source === body.model.source
        ) ?? systemModel;
      return jsonResponse({
        preview: previewFor(body.sourceNodeIds, selectedModel, nodes, previewOverrides?.(body))
      });
    }
    if (url.endsWith('/merges') && body) {
      mergeRequests.push(body);
      if (mergeHandler) {
        return mergeHandler(body);
      }
      return jsonResponse(
        {
          node: createdNode,
          job: {
            id: '00000000-0000-4000-8000-000000000901',
            nodeId: createdNode.id,
            status: 'queued',
            partialAnswer: '',
            errorMessage: null,
            createdAt: createdNode.createdAt,
            startedAt: null,
            finishedAt: null
          }
        },
        201
      );
    }
    return jsonResponse({}, 404);
  });
  return { fetchMock, previewRequests, mergeRequests };
}

function renderPanel(overrides: Partial<MergePanelProps> = {}) {
  const nodes = overrides.nodes ?? [node('a', 'Branch A'), node('b', 'Branch B')];
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const props: MergePanelProps = {
    threadId,
    sourceNodeIds: nodes.slice(0, 2).map((item) => item.id),
    nodes,
    availableModels: [systemModel, userModel],
    preferredModel: defaultModelRef,
    generating: false,
    onCancel: vi.fn(),
    onCreated: vi.fn(),
    onOpenNode: vi.fn(),
    ...overrides
  };
  const result = render(
    <QueryClientProvider client={queryClient}>
      <MergePanel {...props} />
    </QueryClientProvider>
  );
  return { ...result, props, nodes };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('MergePanel', () => {
  it('reorders and removes sources and submits the confirmed reading order', async () => {
    const nodes = [node('a', 'Branch A'), node('b', 'Branch B'), node('c', 'Branch C')];
    const { fetchMock, mergeRequests } = createFetchMock({ nodes });
    vi.stubGlobal('fetch', fetchMock);
    const { container, props } = renderPanel({ nodes, sourceNodeIds: ['a', 'b', 'c'] });
    const sourceList = container.querySelector('.merge-source-list') as HTMLElement;
    const titles = () =>
      within(sourceList)
        .getAllByRole('listitem')
        .map((item) => item.querySelector('strong')?.textContent);

    expect(titles()).toEqual(['Branch A', 'Branch B', 'Branch C']);
    await userEvent.click(screen.getByRole('button', { name: '上移来源 Branch B' }));
    expect(titles()).toEqual(['Branch B', 'Branch A', 'Branch C']);
    await userEvent.click(screen.getByRole('button', { name: '移除来源 Branch C' }));
    expect(titles()).toEqual(['Branch B', 'Branch A']);

    await userEvent.type(screen.getByLabelText('问题（必填）'), 'Compare branches');
    await waitFor(() => expect(screen.getByRole('button', { name: '合并并提问' })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: '合并并提问' }));

    await waitFor(() => expect(mergeRequests).toHaveLength(1));
    expect(mergeRequests[0]).toEqual({
      sourceNodeIds: ['b', 'a'],
      question: 'Compare branches',
      model: defaultModelRef
    });
    expect(props.onCreated).toHaveBeenCalledWith(createdNode);
  });

  it('preserves ancestor and descendant selections and shows one inclusion warning', async () => {
    const nodes = [node('a', 'Ancestor'), node('b', 'Descendant', { parentId: 'a' })];
    const { fetchMock } = createFetchMock({
      nodes,
      previewOverrides: () => ({
        inclusionWarnings: [
          { sourceNodeId: 'a', relatedNodeId: 'b', relation: 'ancestor' },
          { sourceNodeId: 'b', relatedNodeId: 'a', relation: 'descendant' }
        ]
      })
    });
    vi.stubGlobal('fetch', fetchMock);
    const { container } = renderPanel({ nodes, sourceNodeIds: ['a', 'b'] });

    expect(await screen.findByText('来源存在包含关系，已全部保留')).toBeInTheDocument();
    expect(screen.getAllByText(/存在祖先与后代关系/)).toHaveLength(1);
    const sourceList = container.querySelector('.merge-source-list') as HTMLElement;
    expect(within(sourceList).getAllByRole('listitem')).toHaveLength(2);
    expect(within(sourceList).getByText('Ancestor')).toBeInTheDocument();
    expect(within(sourceList).getByText('Descendant')).toBeInTheDocument();
  });

  it('keeps invalid sources visible and blocks submission instead of replacing them', async () => {
    const nodes = [
      node('a', 'Completed source'),
      node('b', 'Generating source', { status: 'generating' })
    ];
    const { fetchMock, previewRequests } = createFetchMock({ nodes });
    vi.stubGlobal('fetch', fetchMock);
    renderPanel({ nodes, sourceNodeIds: ['a', 'b'] });

    expect(screen.getByText('Generating source')).toBeInTheDocument();
    expect(screen.getByText('该节点不是已完成状态，不能作为合并来源')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('问题（必填）'), 'Can I merge?');
    expect(screen.getByRole('button', { name: '合并并提问' })).toBeDisabled();
    expect(screen.getByText(/请先移除 1 个未完成来源/)).toBeInTheDocument();
    expect(previewRequests).toHaveLength(0);
  });

  it('allows seven or more sources without a source-count warning', async () => {
    const nodes = Array.from({ length: 7 }, (_, index) =>
      node(`n-${index + 1}`, `Branch ${index + 1}`)
    );
    const { fetchMock, mergeRequests } = createFetchMock({ nodes });
    vi.stubGlobal('fetch', fetchMock);
    renderPanel({ nodes, sourceNodeIds: nodes.map((item) => item.id) });

    expect(screen.getByRole('heading', { name: '合并 7 个来源并提问' })).toBeInTheDocument();
    expect(screen.queryByText(/来源数量/)).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('问题（必填）'), 'Synthesize all branches');
    await waitFor(() => expect(screen.getByRole('button', { name: '合并并提问' })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: '合并并提问' }));

    await waitFor(() => expect(mergeRequests).toHaveLength(1));
    expect(mergeRequests[0].sourceNodeIds).toEqual(nodes.map((item) => item.id));
  });

  it('offers opening the existing node when the preview finds a duplicate merge', async () => {
    const nodes = [node('a', 'Branch A'), node('b', 'Branch B')];
    const { fetchMock } = createFetchMock({
      nodes,
      previewOverrides: (body) =>
        body.question === 'Compare?'
          ? {
              duplicateMerge: {
                existingNodeId: 'existing-merge',
                existingNodeTitle: 'Existing merge'
              }
            }
          : {}
    });
    vi.stubGlobal('fetch', fetchMock);
    const { props } = renderPanel({ nodes, sourceNodeIds: ['a', 'b'] });

    await userEvent.type(screen.getByLabelText('问题（必填）'), 'Compare?');
    expect(await screen.findByText('已存在相同来源顺序和问题的合并节点')).toBeInTheDocument();
    expect(screen.getByText(/Existing merge/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '合并并提问' })).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: '打开已有节点' }));
    expect(props.onOpenNode).toHaveBeenCalledWith('existing-merge');
    expect(props.onCancel).toHaveBeenCalledTimes(1);
  });

  it('handles a duplicate conflict on submit and retries only after choosing to create anyway', async () => {
    const nodes = [node('a', 'Branch A'), node('b', 'Branch B')];
    const { fetchMock, mergeRequests } = createFetchMock({
      nodes,
      mergeHandler: (body) => {
        if (!body.allowDuplicate) {
          return jsonResponse(
            {
              error: {
                code: 'DUPLICATE_MERGE',
                message: '已存在相同合并。',
                details: {
                  existingNodeId: 'existing-merge',
                  existingNodeTitle: 'Existing merge'
                }
              }
            },
            409
          );
        }
        return jsonResponse({ node: createdNode, job: {} }, 201);
      }
    });
    vi.stubGlobal('fetch', fetchMock);
    const { props } = renderPanel({ nodes, sourceNodeIds: ['a', 'b'] });

    await userEvent.type(screen.getByLabelText('问题（必填）'), 'Compare branches');
    await waitFor(() => expect(screen.getByRole('button', { name: '合并并提问' })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: '合并并提问' }));

    expect(await screen.findByText('已存在相同来源顺序和问题的合并节点')).toBeInTheDocument();
    expect(mergeRequests[0].allowDuplicate).toBeUndefined();
    await userEvent.click(screen.getByRole('button', { name: '仍然新建' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '合并并提问' })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: '合并并提问' }));

    await waitFor(() => expect(mergeRequests).toHaveLength(2));
    expect(mergeRequests[1].allowDuplicate).toBe(true);
    expect(props.onCreated).toHaveBeenCalledWith(createdNode);
  });

  it('submits with an independently selected merge model and recalculates the preview', async () => {
    const nodes = [node('a', 'Branch A'), node('b', 'Branch B')];
    const { fetchMock, previewRequests, mergeRequests } = createFetchMock({ nodes });
    vi.stubGlobal('fetch', fetchMock);
    renderPanel({ nodes, sourceNodeIds: ['a', 'b'] });

    await userEvent.selectOptions(
      screen.getByLabelText('本次合并使用模型'),
      `user:${userModel.modelId}`
    );
    await userEvent.type(screen.getByLabelText('问题（必填）'), 'Use my model');
    await waitFor(() =>
      expect(
        previewRequests.some(
          (body) =>
            body.model.source === 'user' &&
            body.model.id === userModel.modelId &&
            body.question === 'Use my model'
        )
      ).toBe(true)
    );
    await waitFor(() => expect(screen.getByRole('button', { name: '合并并提问' })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: '合并并提问' }));

    await waitFor(() => expect(mergeRequests).toHaveLength(1));
    expect(mergeRequests[0].model).toEqual({ id: userModel.modelId, source: 'user' });
  });

  it('blocks submission when the selected model cannot fit the merge context', async () => {
    const nodes = [node('a', 'Branch A'), node('b', 'Branch B')];
    const { fetchMock } = createFetchMock({
      nodes,
      previewOverrides: () => ({
        budgetStatus: 'blocked',
        budgetRatio: 1.2,
        budgetMessage: '合并上下文超过可用输入预算。'
      })
    });
    vi.stubGlobal('fetch', fetchMock);
    renderPanel({ nodes, sourceNodeIds: ['a', 'b'] });

    await userEvent.type(screen.getByLabelText('问题（必填）'), 'Too much context');
    expect(
      await screen.findByText('合并上下文超过所选模型的可用输入上限，请调整来源、问题或切换模型。')
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '合并并提问' })).toBeDisabled();
  });
});
