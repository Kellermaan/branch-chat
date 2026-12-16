import { describe, expect, it } from 'vitest';
import type { GenerationJobView, NodeView } from '@branch-chat/shared';
import { applyJobToNodes, jobStatusToNodeStatus, parseSseJson } from './conversation-events';

const baseNode: NodeView = {
  id: '00000000-0000-4000-8000-000000000201',
  threadId: '00000000-0000-4000-8000-000000000101',
  parentId: null,
  kind: 'message',
  title: 'Node',
  question: 'Question?',
  answer: '',
  status: 'generating',
  modelSnapshot: {
    modelId: '00000000-0000-4000-8000-000000000001',
    source: 'system',
    name: 'System Pro',
    providerModel: 'system-pro',
    contextWindow: 128000,
    maxOutput: 8192,
    inputPricePer1M: null,
    outputPricePer1M: null
  },
  promptTokens: null,
  completionTokens: null,
  tokensEstimated: false,
  costEstimate: null,
  errorMessage: null,
  version: 2,
  createdAt: '2026-12-16T00:00:00.000Z',
  updatedAt: '2026-12-16T00:00:00.000Z',
  startedAt: '2026-12-16T00:00:00.000Z',
  completedAt: null,
  sources: []
};

function job(overrides: Partial<GenerationJobView> = {}): GenerationJobView {
  return {
    id: '00000000-0000-4000-8000-000000000901',
    nodeId: baseNode.id,
    status: 'running',
    partialAnswer: 'partial',
    errorMessage: null,
    createdAt: '2026-12-16T00:00:00.000Z',
    startedAt: '2026-12-16T00:00:01.000Z',
    finishedAt: null,
    ...overrides
  };
}

describe('conversation events', () => {
  it('maps queued and running jobs to generating nodes', () => {
    expect(jobStatusToNodeStatus('queued')).toBe('generating');
    expect(jobStatusToNodeStatus('running')).toBe('generating');
    expect(jobStatusToNodeStatus('completed')).toBe('completed');
    expect(jobStatusToNodeStatus('stopped')).toBe('stopped');
    expect(jobStatusToNodeStatus('failed')).toBe('failed');
    expect(jobStatusToNodeStatus('interrupted')).toBe('interrupted');
  });

  it('applies partial answers to the matching node only', () => {
    const other = { ...baseNode, id: '00000000-0000-4000-8000-000000000202', answer: 'keep' };
    const updated = applyJobToNodes([baseNode, other], job({ partialAnswer: 'Hello' }));

    expect(updated[0]).toMatchObject({ status: 'generating', answer: 'Hello', errorMessage: null });
    expect(updated[1]).toBe(other);
  });

  it('records terminal job state and errors', () => {
    const failed = applyJobToNodes(
      [baseNode],
      job({ status: 'failed', partialAnswer: 'half', errorMessage: '上游超时', finishedAt: '2026-12-16T00:01:00.000Z' })
    )[0];
    expect(failed).toMatchObject({
      status: 'failed',
      answer: 'half',
      errorMessage: '上游超时',
      completedAt: null
    });

    const completed = applyJobToNodes(
      [baseNode],
      job({ status: 'completed', partialAnswer: 'done', finishedAt: '2026-12-16T00:02:00.000Z' })
    )[0];
    expect(completed).toMatchObject({
      status: 'completed',
      answer: 'done',
      errorMessage: null,
      completedAt: '2026-12-16T00:02:00.000Z'
    });
  });

  it('ignores malformed SSE payloads', () => {
    expect(parseSseJson('not-json')).toBeNull();
    expect(parseSseJson('{"ok":true}')).toEqual({ ok: true });
  });
});
