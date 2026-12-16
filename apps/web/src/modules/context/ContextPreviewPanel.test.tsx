import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { ContextPreview } from '@branch-chat/shared';
import { ContextPreviewPanel } from './ContextPreviewPanel';

const preview: ContextPreview = {
  threadId: '00000000-0000-4000-8000-000000000101',
  mode: 'merge',
  entries: [
    { kind: 'node', nodeId: 'root' },
    { kind: 'node', nodeId: 'branch-a' }
  ],
  numberedNodes: [
    {
      number: 1,
      nodeId: 'root',
      title: 'Root question',
      kind: 'message',
      question: 'Root?',
      answer: 'Root answer',
      status: 'completed',
      modelSnapshot: {
        modelId: '00000000-0000-4000-8000-000000000001',
        source: 'system',
        name: 'System Pro',
        providerModel: 'system-pro',
        contextWindow: 128000,
        maxOutput: 8192,
        inputPricePer1M: null,
        outputPricePer1M: null
      }
    },
    {
      number: 2,
      nodeId: 'branch-a',
      title: 'Branch A',
      kind: 'message',
      question: 'A?',
      answer: 'A answer',
      status: 'completed',
      modelSnapshot: {
        modelId: '00000000-0000-4000-8000-000000000001',
        source: 'system',
        name: 'System Pro',
        providerModel: 'system-pro',
        contextWindow: 128000,
        maxOutput: 8192,
        inputPricePer1M: null,
        outputPricePer1M: null
      }
    }
  ],
  commonNodeIds: ['root'],
  sourceGroups: [
    {
      sourceNodeId: 'branch-a',
      sourceTitle: 'Branch A',
      addedNodeCount: 1,
      entries: [{ kind: 'node', nodeId: 'branch-a' }]
    }
  ],
  excludedSiblings: [{ nodeId: 'branch-b', title: 'Unused branch', descendantCount: 2 }],
  estimatedInputTokens: 7200,
  availableInputTokens: 10000,
  budgetRatio: 0.72,
  budgetStatus: 'warning',
  budgetMessage: '上下文已较长，请留意预算。',
  model: {
    modelId: '00000000-0000-4000-8000-000000000001',
    source: 'system',
    name: 'System Pro',
    providerModel: 'system-pro',
    contextWindow: 128000,
    maxOutput: 8192,
    inputPricePer1M: null,
    outputPricePer1M: null
  },
  promptText: '共同上下文\n\n当前问题：Compare?',
  duplicateMerge: null,
  similarMerge: null,
  inclusionWarnings: []
};

afterEach(() => {
  cleanup();
});

describe('ContextPreviewPanel', () => {
  it('shows the reading order, excluded siblings, and budget warning when expanded', async () => {
    render(<ContextPreviewPanel preview={preview} question="Compare?" />);

    expect(screen.getByText('上下文已较长')).toBeInTheDocument();
    expect(screen.getByText(/72%/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /上下文预览/ }));

    expect(screen.getByText('共同上下文')).toBeInTheDocument();
    expect(screen.getByText('来源上下文（按阅读顺序）')).toBeInTheDocument();
    expect(screen.getByText('Unused branch')).toBeInTheDocument();
    expect(screen.getByText(/仅展示，不会发送/)).toBeInTheDocument();
    expect(screen.getByText('Compare?')).toBeInTheDocument();
  });

  it('blocks over-budget previews and provides remediation guidance', () => {
    render(
      <ContextPreviewPanel
        preview={{ ...preview, budgetStatus: 'blocked', budgetRatio: 1.08, budgetMessage: '超过上下文上限。' }}
        defaultOpen
      />
    );

    expect(screen.getByText('超过预算上限')).toBeInTheDocument();
    expect(screen.getByText(/建议缩短路径/)).toBeInTheDocument();
    expect(screen.getByText(/108%/)).toBeInTheDocument();
  });
});
