import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NodeView } from '@branch-chat/shared';
import { ThreadOutline } from './ThreadOutline';

const modelSnapshot = {
  modelId: '00000000-0000-4000-8000-000000000001',
  source: 'system' as const,
  name: 'System Pro',
  providerModel: 'system-pro',
  contextWindow: 128000,
  maxOutput: 8192,
  inputPricePer1M: null,
  outputPricePer1M: null
};

function node(id: string, overrides: Partial<NodeView> = {}): NodeView {
  return {
    id,
    threadId: '00000000-0000-4000-8000-000000000101',
    parentId: null,
    kind: 'message',
    title: id,
    question: `Question ${id}`,
    answer: `Answer ${id}`,
    status: 'completed',
    modelSnapshot,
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
    sources: [],
    ...overrides
  };
}

afterEach(() => {
  cleanup();
});

describe('ThreadOutline', () => {
  it('renders hierarchy metadata and reports single or multi selection', () => {
    const root = node('root', { title: 'Root topic', createdAt: '2026-12-16T00:00:01.000Z' });
    const branch = node('branch', {
      parentId: 'root',
      title: 'Branch topic',
      createdAt: '2026-12-16T00:00:02.000Z'
    });
    const merge = node('merge', {
      kind: 'merge',
      title: 'Merged conclusion',
      createdAt: '2026-12-16T00:00:03.000Z',
      sources: [
        { nodeId: 'root', title: 'Root topic', position: 1, status: 'completed' },
        { nodeId: 'branch', title: 'Branch topic', position: 2, status: 'completed' }
      ]
    });
    const onSelectNode = vi.fn();

    render(
      <ThreadOutline
        nodes={[merge, branch, root]}
        selectedIds={['root', 'branch']}
        onSelectNode={onSelectNode}
      />
    );

    expect(screen.getByText('3 个节点')).toBeInTheDocument();
    expect(screen.getByText('来源：Root topic、Branch topic')).toBeInTheDocument();
    expect(screen.getByText(/1 个子分支/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Root topic/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /^Root topic/ })).toHaveTextContent('1');
    expect(screen.getByRole('button', { name: /Merged conclusion/ })).toHaveTextContent('合并');

    fireEvent.click(screen.getByRole('button', { name: /Merged conclusion/ }));
    expect(onSelectNode).toHaveBeenLastCalledWith('merge', false);

    fireEvent.click(screen.getByRole('button', { name: /^Root topic/ }), { ctrlKey: true });
    expect(onSelectNode).toHaveBeenLastCalledWith('root', true);
  });

  it('shows an empty state when a thread has no nodes', () => {
    render(<ThreadOutline nodes={[]} selectedIds={[]} onSelectNode={vi.fn()} />);
    expect(screen.getByText('会话还没有节点。')).toBeInTheDocument();
  });

  it('collapses and expands descendant rows per node without affecting other roots', () => {
    const root = node('root', { title: 'Root topic', createdAt: '2026-12-16T00:00:01.000Z' });
    const branch = node('branch', {
      parentId: 'root',
      title: 'Branch topic',
      createdAt: '2026-12-16T00:00:02.000Z'
    });
    const leaf = node('leaf', {
      parentId: 'branch',
      title: 'Leaf topic',
      createdAt: '2026-12-16T00:00:03.000Z'
    });
    const sibling = node('sibling', {
      parentId: 'root',
      title: 'Sibling topic',
      createdAt: '2026-12-16T00:00:04.000Z'
    });
    const otherRoot = node('other-root', {
      title: 'Other root',
      createdAt: '2026-12-16T00:00:05.000Z'
    });
    const otherChild = node('other-child', {
      parentId: 'other-root',
      title: 'Other child',
      createdAt: '2026-12-16T00:00:06.000Z'
    });
    const onSelectNode = vi.fn();

    render(
      <ThreadOutline
        nodes={[root, branch, leaf, sibling, otherRoot, otherChild]}
        selectedIds={[]}
        onSelectNode={onSelectNode}
      />
    );

    expect(screen.getByRole('button', { name: '隐藏 Root topic 的子节点' })).toHaveAttribute(
      'aria-expanded',
      'true'
    );
    expect(screen.queryByRole('button', { name: /隐藏 Leaf topic 的子节点/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '隐藏 Root topic 的子节点' }));

    expect(screen.getByRole('button', { name: '展开 Root topic 的子节点' })).toHaveAttribute(
      'aria-expanded',
      'false'
    );
    expect(screen.queryByRole('button', { name: /^Branch topic/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Leaf topic/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Sibling topic/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Other root/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Other child/ })).toBeInTheDocument();
    expect(onSelectNode).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '展开 Root topic 的子节点' }));

    expect(screen.getByRole('button', { name: /^Branch topic/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Leaf topic/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Sibling topic/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '隐藏 Branch topic 的子节点' }));

    expect(screen.getByRole('button', { name: /^Root topic/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Branch topic/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Sibling topic/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Leaf topic/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '展开 Branch topic 的子节点' }));

    expect(screen.getByRole('button', { name: /^Leaf topic/ })).toBeInTheDocument();
  });

  it('collapses merge nodes and their children that depend on a collapsed branch through sources', () => {
    const root = node('root', { title: 'Root topic', createdAt: '2026-12-16T00:00:01.000Z' });
    const branchA = node('branch-a', {
      parentId: 'root',
      title: 'Branch A',
      createdAt: '2026-12-16T00:00:02.000Z'
    });
    const branchB = node('branch-b', {
      parentId: 'root',
      title: 'Branch B',
      createdAt: '2026-12-16T00:00:03.000Z'
    });
    const merge = node('merge', {
      kind: 'merge',
      title: 'Merged conclusion',
      createdAt: '2026-12-16T00:00:04.000Z',
      sources: [
        { nodeId: 'branch-a', title: 'Branch A', position: 1, status: 'completed' },
        { nodeId: 'branch-b', title: 'Branch B', position: 2, status: 'completed' }
      ]
    });
    const mergeChild = node('merge-child', {
      parentId: 'merge',
      title: 'After merge',
      createdAt: '2026-12-16T00:00:05.000Z'
    });

    render(
      <ThreadOutline
        nodes={[root, branchA, branchB, merge, mergeChild]}
        selectedIds={[]}
        onSelectNode={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '隐藏 Root topic 的子节点' }));

    expect(screen.queryByRole('button', { name: /^Branch A/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Branch B/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Merged conclusion/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^After merge/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '展开 Root topic 的子节点' }));

    expect(screen.getByRole('button', { name: /^Merged conclusion/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^After merge/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '隐藏 Branch A 的子节点' }));

    expect(screen.getByRole('button', { name: /^Branch B/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Merged conclusion/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^After merge/ })).not.toBeInTheDocument();
  });
});
