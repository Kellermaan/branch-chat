import { describe, expect, it } from 'vitest';
import type { NodeView } from '@branch-chat/shared';
import {
  buildGraphEdges,
  buildOutlineRows,
  CANVAS_COLUMN_GAP,
  CANVAS_CONNECTION_HANDLE_SIZE,
  CANVAS_NODE_HEIGHT,
  CANVAS_NODE_WIDTH,
  CANVAS_ROW_GAP,
  canvasConnectionHandleBounds,
  canvasConnectionHandleId,
  canvasConnectionPointFromPointer,
  canvasNodeContentDensity,
  clampCanvasConnectionRatio,
  computeGraphDepths,
  defaultGraphEdgeConnections,
  getAncestorIds,
  highlightedNodeIds,
  layoutGraph,
  planCanvasNodeContent,
  selectionHasNewMerge
} from './graph-model';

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

function node(
  id: string,
  overrides: Partial<NodeView> = {}
): NodeView {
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

function branchFixture() {
  const root = node('root', { createdAt: '2026-12-16T00:00:01.000Z' });
  const branchA = node('branch-a', {
    parentId: 'root',
    createdAt: '2026-12-16T00:00:02.000Z'
  });
  const branchB = node('branch-b', {
    parentId: 'root',
    createdAt: '2026-12-16T00:00:03.000Z'
  });
  const merge = node('merge', {
    kind: 'merge',
    title: 'Merge branch',
    createdAt: '2026-12-16T00:00:04.000Z',
    sources: [
      { nodeId: 'branch-a', title: 'branch-a', position: 1, status: 'completed' },
      { nodeId: 'branch-b', title: 'branch-b', position: 2, status: 'completed' }
    ]
  });
  return { root, branchA, branchB, merge };
}

describe('canvas graph model', () => {
  it('computes merge depths and emits both parent and source edges', () => {
    const { root, branchA, branchB, merge } = branchFixture();
    const nodes = [root, branchA, branchB, merge];

    const depths = computeGraphDepths(nodes);
    expect(depths.get('root')).toBe(0);
    expect(depths.get('branch-a')).toBe(1);
    expect(depths.get('branch-b')).toBe(1);
    expect(depths.get('merge')).toBe(2);

    const edges = buildGraphEdges(nodes);
    expect(edges).toContainEqual({
      id: 'parent:root->branch-a',
      source: 'root',
      target: 'branch-a',
      kind: 'parent'
    });
    expect(edges).toContainEqual({
      id: 'source:branch-b->merge',
      source: 'branch-b',
      target: 'merge',
      kind: 'source'
    });
    expect(edges).toHaveLength(4);
  });

  it('distributes default connection ratios evenly across shared node edges', () => {
    const { root, branchA, branchB, merge } = branchFixture();
    const defaults = defaultGraphEdgeConnections(buildGraphEdges([root, branchA, branchB, merge]));

    expect(defaults.get('parent:root->branch-a')).toEqual({
      sourceSide: 'right',
      sourceRatio: 1 / 3,
      targetSide: 'left',
      targetRatio: 0.5
    });
    expect(defaults.get('parent:root->branch-b')).toEqual({
      sourceSide: 'right',
      sourceRatio: 2 / 3,
      targetSide: 'left',
      targetRatio: 0.5
    });
    expect(defaults.get('source:branch-a->merge')).toEqual({
      sourceSide: 'right',
      sourceRatio: 0.5,
      targetSide: 'left',
      targetRatio: 1 / 3
    });
    expect(defaults.get('source:branch-b->merge')).toEqual({
      sourceSide: 'right',
      sourceRatio: 0.5,
      targetSide: 'left',
      targetRatio: 2 / 3
    });
  });

  it('keeps connection handle geometry relative to the current node size', () => {
    expect(clampCanvasConnectionRatio(-1)).toBe(0);
    expect(clampCanvasConnectionRatio(2)).toBe(1);
    expect(clampCanvasConnectionRatio(0.123456)).toBe(0.1235);
    expect(clampCanvasConnectionRatio(Number.NaN)).toBe(0.5);
    expect(canvasConnectionHandleId('source', 'parent:root->branch-a')).toBe(
      'source:parent:root->branch-a'
    );

    const half = CANVAS_CONNECTION_HANDLE_SIZE / 2;
    expect(
      canvasConnectionHandleBounds({ width: 238, height: 118 }, 'right', 0.5)
    ).toEqual({
      x: 238 - half,
      y: 118 * 0.5 - half,
      width: CANVAS_CONNECTION_HANDLE_SIZE,
      height: CANVAS_CONNECTION_HANDLE_SIZE
    });
    expect(
      canvasConnectionHandleBounds({ width: 380, height: 250 }, 'left', 0.8)
    ).toEqual({
      x: -half,
      y: 250 * 0.8 - half,
      width: CANVAS_CONNECTION_HANDLE_SIZE,
      height: CANVAS_CONNECTION_HANDLE_SIZE
    });
    expect(
      canvasConnectionHandleBounds({ width: 380, height: 250 }, 'top', 0.25)
    ).toEqual({
      x: 380 * 0.25 - half,
      y: -half,
      width: CANVAS_CONNECTION_HANDLE_SIZE,
      height: CANVAS_CONNECTION_HANDLE_SIZE
    });
    expect(
      canvasConnectionHandleBounds({ width: 380, height: 250 }, 'bottom', 0.75)
    ).toEqual({
      x: 380 * 0.75 - half,
      y: 250 - half,
      width: CANVAS_CONNECTION_HANDLE_SIZE,
      height: CANVAS_CONNECTION_HANDLE_SIZE
    });
  });

  it('selects a node side from the pointer position and clamps ratios on that side', () => {
    const rect = { left: 100, top: 200, width: 200, height: 100 };

    expect(canvasConnectionPointFromPointer(110, 250, rect)).toEqual({
      side: 'left',
      ratio: 0.5
    });
    expect(canvasConnectionPointFromPointer(290, 230, rect)).toEqual({
      side: 'right',
      ratio: 0.3
    });
    expect(canvasConnectionPointFromPointer(250, 210, rect)).toEqual({
      side: 'top',
      ratio: 0.75
    });
    expect(canvasConnectionPointFromPointer(150, 290, rect)).toEqual({
      side: 'bottom',
      ratio: 0.25
    });
    expect(canvasConnectionPointFromPointer(50, 100, rect)).toEqual({
      side: 'top',
      ratio: 0
    });
  });

  it('highlights a selected node with its full ancestor chain across merges', () => {
    const { root, branchA, branchB, merge } = branchFixture();
    const child = node('merge-child', { parentId: 'merge' });
    const nodes = [root, branchA, branchB, merge, child];

    expect([...getAncestorIds(nodes, 'merge-child')].sort()).toEqual(
      ['branch-a', 'branch-b', 'merge', 'root'].sort()
    );
    expect([...highlightedNodeIds(nodes, ['branch-a'])].sort()).toEqual(
      ['branch-a', 'root'].sort()
    );
    expect([...highlightedNodeIds(nodes, ['merge-child'])].sort()).toEqual(
      ['branch-a', 'branch-b', 'merge', 'merge-child', 'root'].sort()
    );
  });

  it('builds an ordered outline with child counts and merge source titles', () => {
    const { root, branchA, branchB, merge } = branchFixture();
    const rows = buildOutlineRows([merge, branchB, root, branchA]);

    expect(rows.map((row) => row.node.id)).toEqual(['root', 'branch-a', 'branch-b', 'merge']);
    expect(rows[0].childCount).toBe(2);
    expect(rows[1].childCount).toBe(1);
    expect(rows[2].childCount).toBe(1);
    expect(rows[3].childCount).toBe(0);
    expect(rows[3].sourceTitles).toEqual(['branch-a', 'branch-b']);
  });

  it('keeps existing positions and appends new ordinary nodes incrementally', () => {
    const { root, branchA, branchB } = branchFixture();
    const initialNodes = [root, branchA, branchB];
    const initial = layoutGraph(initialNodes);
    const columnWidth = CANVAS_NODE_WIDTH + CANVAS_COLUMN_GAP;

    expect(initial.positions.get('root')?.x).toBe(0);
    expect(initial.positions.get('branch-a')?.x).toBe(columnWidth);
    expect(initial.positions.get('branch-b')?.x).toBe(columnWidth);

    const branchAChild = node('branch-a-child', { parentId: 'branch-a' });
    const next = layoutGraph([...initialNodes, branchAChild], initial.positions);

    expect(next.positions.get('root')).toEqual(initial.positions.get('root'));
    expect(next.positions.get('branch-a')).toEqual(initial.positions.get('branch-a'));
    expect(next.positions.get('branch-a-child')).toEqual({
      x: columnWidth * 2,
      y: initial.positions.get('branch-a')?.y
    });
  });

  it('places a new root inside the current viewport instead of the graph origin', () => {
    const existingRoot = node('existing-root', { createdAt: '2026-12-16T00:00:01.000Z' });
    const newRoot = node('new-root', { createdAt: '2026-12-16T00:00:02.000Z' });
    const existingPosition = { x: 2400, y: 1800 };
    const viewport = { x: -1000, y: -500, zoom: 2, width: 1200, height: 800 };

    const next = layoutGraph(
      [existingRoot, newRoot],
      new Map([['existing-root', existingPosition]]),
      undefined,
      viewport
    );

    expect(next.positions.get('existing-root')).toEqual(existingPosition);
    expect(next.positions.get('new-root')).toEqual({
      x: 681,
      y: 391
    });
  });

  it('places a new root in the nearest free viewport position when the center is occupied', () => {
    const existingRoot = node('existing-root', { createdAt: '2026-12-16T00:00:01.000Z' });
    const newRoot = node('new-root', { createdAt: '2026-12-16T00:00:02.000Z' });
    const viewport = { x: 0, y: 0, zoom: 1, width: 1000, height: 700 };
    const preferred = {
      x: (viewport.width - CANVAS_NODE_WIDTH) / 2,
      y: (viewport.height - CANVAS_NODE_HEIGHT) / 2
    };

    const next = layoutGraph(
      [existingRoot, newRoot],
      new Map([['existing-root', preferred]]),
      undefined,
      viewport
    );

    const placed = next.positions.get('new-root')!;
    expect(next.positions.get('existing-root')).toEqual(preferred);
    expect(placed).toEqual({
      x: preferred.x,
      y: preferred.y - CANVAS_NODE_HEIGHT - CANVAS_ROW_GAP
    });
    expect(placed.x).toBeGreaterThanOrEqual(0);
    expect(placed.y).toBeGreaterThanOrEqual(0);
    expect(placed.x + CANVAS_NODE_WIDTH).toBeLessThanOrEqual(viewport.width);
    expect(placed.y + CANVAS_NODE_HEIGHT).toBeLessThanOrEqual(viewport.height);
  });

  it('keeps child placement relative to the parent when a viewport is available', () => {
    const { root, branchA } = branchFixture();
    const parentPosition = { x: 640, y: 420 };
    const positions = new Map([
      ['root', parentPosition],
      ['branch-a', { x: 40, y: 60 }]
    ]);
    const viewport = { x: 0, y: 0, zoom: 1, width: 1000, height: 700 };
    const child = node('root-child', {
      parentId: 'root',
      createdAt: '2026-12-16T00:00:05.000Z'
    });

    const next = layoutGraph([root, branchA, child], positions, undefined, viewport);

    expect(next.positions.get('root-child')).toEqual({
      x: parentPosition.x + CANVAS_NODE_WIDTH + CANVAS_COLUMN_GAP,
      y: parentPosition.y
    });
  });

  it('places a new child beside a manually moved and resized parent', () => {
    const { root, branchA } = branchFixture();
    const parentPosition = { x: 640, y: 420 };
    const parentSize = { width: 420, height: 300 };
    const positions = new Map([
      ['root', parentPosition],
      ['branch-a', { x: 40, y: 60 }]
    ]);
    const sizes = new Map([['root', parentSize]]);
    const child = node('root-child', {
      parentId: 'root',
      createdAt: '2026-12-16T00:00:05.000Z'
    });

    const next = layoutGraph([root, branchA, child], positions, sizes);

    expect(next.positions.get('root')).toEqual(parentPosition);
    expect(next.positions.get('branch-a')).toEqual({ x: 40, y: 60 });
    expect(next.positions.get('root-child')).toEqual({
      x: parentPosition.x + parentSize.width + CANVAS_COLUMN_GAP,
      y: parentPosition.y + (parentSize.height - CANVAS_NODE_HEIGHT) / 2
    });
  });

  it('places a colliding sibling at the nearest vertical free position without moving existing nodes', () => {
    const { root, branchA } = branchFixture();
    const rootPosition = { x: 200, y: 300 };
    const siblingPosition = {
      x: rootPosition.x + CANVAS_NODE_WIDTH + CANVAS_COLUMN_GAP,
      y: rootPosition.y
    };
    const siblingSize = { width: CANVAS_NODE_WIDTH, height: 260 };
    const positions = new Map([
      ['root', rootPosition],
      ['branch-a', siblingPosition]
    ]);
    const sizes = new Map([['branch-a', siblingSize]]);
    const newSibling = node('branch-c', { parentId: 'root' });

    const next = layoutGraph([root, branchA, newSibling], positions, sizes);

    expect(next.positions.get('root')).toEqual(rootPosition);
    expect(next.positions.get('branch-a')).toEqual(siblingPosition);
    expect(next.positions.get('branch-c')).toEqual({
      x: siblingPosition.x,
      y: siblingPosition.y - CANVAS_NODE_HEIGHT - CANVAS_ROW_GAP
    });
  });

  it('preserves manually moved positions and places a merge node near its sources', () => {
    const { root, branchA, branchB, merge } = branchFixture();
    const initial = layoutGraph([root, branchA, branchB]);
    const manualPositions = new Map(initial.positions);
    const branchAPosition = { x: 520, y: 680 };
    const branchBPosition = { x: 120, y: 200 };
    const branchASize = { width: 380, height: 250 };
    manualPositions.set('branch-a', branchAPosition);
    manualPositions.set('branch-b', branchBPosition);
    const sizes = new Map([['branch-a', branchASize]]);

    const next = layoutGraph([root, branchA, branchB, merge], manualPositions, sizes);

    const rightEdge = Math.max(
      branchAPosition.x + branchASize.width,
      branchBPosition.x + CANVAS_NODE_WIDTH
    );
    const centerY =
      (branchAPosition.y + branchASize.height / 2 +
        branchBPosition.y + CANVAS_NODE_HEIGHT / 2) /
      2;

    expect(next.positions.get('branch-a')).toEqual(branchAPosition);
    expect(next.positions.get('branch-b')).toEqual(branchBPosition);
    expect(next.positions.get('root')).toEqual(manualPositions.get('root'));
    expect(next.positions.get('merge')).toEqual({
      x: rightEdge + CANVAS_COLUMN_GAP,
      y: centerY - CANVAS_NODE_HEIGHT / 2
    });
  });

  it('uses resized node dimensions when placing newly added nodes', () => {
    const { root, branchA, branchB } = branchFixture();
    const initial = layoutGraph([root, branchA]);
    const sizes = new Map([
      ['root', { width: 420, height: CANVAS_NODE_HEIGHT }],
      ['branch-a', { width: CANVAS_NODE_WIDTH, height: 260 }]
    ]);

    const next = layoutGraph([root, branchA, branchB], initial.positions, sizes);

    expect(next.positions.get('branch-b')?.x).toBe(420 + CANVAS_COLUMN_GAP);
    expect(next.positions.get('branch-b')?.y).toBe(
      (initial.positions.get('branch-a')?.y ?? 0) - CANVAS_NODE_HEIGHT - CANVAS_ROW_GAP
    );
  });

  it('selects content density from the rendered node dimensions', () => {
    expect(canvasNodeContentDensity(238, 118)).toBe('standard');
    expect(canvasNodeContentDensity(180, 108)).toBe('compact');
    expect(canvasNodeContentDensity(320, 180)).toBe('expanded');
    expect(canvasNodeContentDensity(380, 250)).toBe('detailed');
    expect(canvasNodeContentDensity(180, 480)).toBe('detailed');
    expect(canvasNodeContentDensity(560, 150)).toBe('expanded');
  });

  it('allocates node content lines from the actual available space', () => {
    const content = {
      title: 'Short title',
      question: 'Question',
      answer: 'Answer text '.repeat(20)
    };

    expect(planCanvasNodeContent(238, 108, content).answerLines).toBe(0);

    const medium = planCanvasNodeContent(238, 140, content);
    expect(medium.titleLines).toBe(1);
    expect(medium.questionLines).toBe(1);
    expect(medium.answerLines).toBeGreaterThanOrEqual(2);

    const expanded = planCanvasNodeContent(380, 250, content);
    expect(expanded.answerLines).toBeGreaterThan(medium.answerLines);

    const longTitle = planCanvasNodeContent(238, 140, {
      ...content,
      title: 'Long title '.repeat(12)
    });
    expect(longTitle.answerLines).toBeLessThanOrEqual(medium.answerLines);
  });

  it('detects a newly added merge so the canvas can run a full relayout', () => {
    const { root, branchA, branchB, merge } = branchFixture();
    expect(selectionHasNewMerge([root, branchA, branchB, merge], new Set())).toBe(true);
    expect(selectionHasNewMerge([root, branchA, branchB, merge], new Set(['merge']))).toBe(false);
  });

  it('lays out a 1000-node chain without dropping nodes', () => {
    const nodes = Array.from({ length: 1000 }, (_, index) => {
      const id = `node-${index}`;
      return node(id, {
        parentId: index === 0 ? null : `node-${index - 1}`,
        createdAt: new Date(Date.UTC(2026, 11, 16, 0, 0, index)).toISOString()
      });
    });

    const depths = computeGraphDepths(nodes);
    const layout = layoutGraph(nodes);
    const columnWidth = CANVAS_NODE_WIDTH + CANVAS_COLUMN_GAP;

    expect(depths.get('node-999')).toBe(999);
    expect(layout.positions.size).toBe(1000);
    expect(layout.positions.get('node-999')?.x).toBe(999 * columnWidth);
  });
});
