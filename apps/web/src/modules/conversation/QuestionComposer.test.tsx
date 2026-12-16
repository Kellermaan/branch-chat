import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AvailableModel, ContextPreview, NodeView } from '@branch-chat/shared';
import { QuestionComposer, type QuestionComposerProps } from './QuestionComposer';

const threadId = '00000000-0000-4000-8000-000000000101';
const model: AvailableModel = {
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

function preview(overrides: Partial<ContextPreview> = {}): ContextPreview {
  return {
    threadId,
    mode: 'root',
    entries: [],
    numberedNodes: [],
    commonNodeIds: [],
    sourceGroups: [],
    excludedSiblings: [],
    estimatedInputTokens: 24,
    availableInputTokens: 119808,
    budgetRatio: 0.0002,
    budgetStatus: 'normal',
    budgetMessage: '上下文充足。',
    model: {
      modelId: model.modelId,
      source: model.source,
      name: model.name,
      providerModel: model.providerModel,
      contextWindow: model.contextWindow,
      maxOutput: model.maxOutput,
      inputPricePer1M: null,
      outputPricePer1M: null
    },
    promptText: 'question',
    duplicateMerge: null,
    similarMerge: null,
    inclusionWarnings: [],
    ...overrides
  };
}

const createdNode: NodeView = {
  id: '00000000-0000-4000-8000-000000000201',
  threadId,
  parentId: null,
  kind: 'message',
  title: 'First question',
  question: 'First question',
  answer: '',
  status: 'generating',
  modelSnapshot: preview().model,
  promptTokens: null,
  completionTokens: null,
  tokensEstimated: false,
  costEstimate: null,
  errorMessage: null,
  version: 1,
  createdAt: '2026-12-16T00:00:00.000Z',
  updatedAt: '2026-12-16T00:00:00.000Z',
  startedAt: null,
  completedAt: null,
  sources: []
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function renderComposer(overrides: Partial<QuestionComposerProps> = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const props: QuestionComposerProps = {
    threadId,
    parentId: null,
    availableModels: [model],
    preferredModel: { id: model.modelId, source: model.source },
    generating: false,
    variant: 'root',
    onCreated: vi.fn(),
    ...overrides
  };
  const result = render(
    <QueryClientProvider client={queryClient}>
      <QuestionComposer {...props} />
    </QueryClientProvider>
  );
  return { ...result, props };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('QuestionComposer', () => {
  it('creates a root node with the selected model and clears the draft', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/context/preview')) {
        return jsonResponse({ preview: preview() });
      }
      if (url.endsWith('/nodes') && init?.method === 'POST') {
        return jsonResponse({ node: createdNode, job: { id: 'job', nodeId: createdNode.id, status: 'queued', partialAnswer: '', errorMessage: null, createdAt: createdNode.createdAt, startedAt: null, finishedAt: null } }, 201);
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    const { props } = renderComposer();

    const textarea = screen.getByLabelText('问题');
    expect(screen.getByRole('button', { name: '提交提问' })).toBeDisabled();
    await userEvent.type(textarea, 'First question');
    await userEvent.click(screen.getByRole('button', { name: '提交提问' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/threads/${threadId}/nodes`,
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            parentId: null,
            question: 'First question',
            model: { id: model.modelId, source: 'system' }
          })
        })
      );
    });
    expect(props.onCreated).toHaveBeenCalledWith(createdNode);
    await waitFor(() => expect(textarea).toHaveValue(''));
  });

  it('blocks submission while the thread is generating', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ preview: preview() })));
    renderComposer({ generating: true, variant: 'continue', parentId: createdNode.id, parentTitle: 'Root' });

    await userEvent.type(screen.getByLabelText('问题'), 'Next question');
    expect(screen.getByText(/当前会话正在生成/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '提交提问' })).toBeDisabled();
  });

  it('blocks submission offline and keeps the draft', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ preview: preview() })));
    renderComposer();

    const textarea = screen.getByLabelText('问题');
    await userEvent.type(textarea, 'Draft question');
    expect(await screen.findByText(/当前离线，无法提交/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '提交提问' })).toBeDisabled();
    expect(textarea).toHaveValue('Draft question');
  });

  it('blocks submission when the context budget is exceeded', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({
          preview: preview({
            budgetStatus: 'blocked',
            budgetRatio: 1.2,
            budgetMessage: '上下文超过可用输入预算。'
          })
        })
      )
    );
    renderComposer({ variant: 'continue', parentId: createdNode.id, parentTitle: 'Root' });

    await userEvent.type(screen.getByLabelText('问题'), 'Too long');
    expect(await screen.findByText(/超过所选模型的可用输入上限/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '提交提问' })).toBeDisabled();
  });

  it('disables generation when the account has no available models', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({}, 404)));
    renderComposer({ availableModels: [], preferredModel: null });

    await userEvent.type(screen.getByLabelText('问题'), 'Question');
    expect(screen.getAllByText(/当前账号没有可用模型/).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: '提交提问' })).toBeDisabled();
  });
});
