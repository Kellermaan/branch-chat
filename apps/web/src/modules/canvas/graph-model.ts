import type { NodeView } from '@branch-chat/shared';

export const CANVAS_NODE_WIDTH = 238;
export const CANVAS_NODE_HEIGHT = 118;
export const CANVAS_COLUMN_GAP = 92;
export const CANVAS_ROW_GAP = 30;

export interface GraphPosition {
  x: number;
  y: number;
}

export interface GraphLayout {
  positions: Map<string, GraphPosition>;
  depths: Map<string, number>;
}

export interface GraphEdgeSpec {
  id: string;
  source: string;
  target: string;
  kind: 'parent' | 'source';
}

export interface OutlineRow {
  node: NodeView;
  depth: number;
  childCount: number;
  sourceTitles: string[];
}

function dependencyIds(node: NodeView, nodeMap: Map<string, NodeView>): string[] {
  const dependencies: string[] = [];
  if (node.parentId && nodeMap.has(node.parentId)) {
    dependencies.push(node.parentId);
  }
  for (const source of node.sources) {
    if (nodeMap.has(source.nodeId)) {
      dependencies.push(source.nodeId);
    }
  }
  return dependencies;
}

export function computeGraphDepths(nodes: NodeView[]): Map<string, number> {
  const nodeMap = new Map(nodes.map((node) => [node.id, node]));
  const depths = new Map<string, number>();
  const visiting = new Set<string>();

  const visit = (nodeId: string): number => {
    const cached = depths.get(nodeId);
    if (cached !== undefined) {
      return cached;
    }
    if (visiting.has(nodeId)) {
      return 0;
    }
    const node = nodeMap.get(nodeId);
    if (!node) {
      return 0;
    }
    visiting.add(nodeId);
    let depth = 0;
    for (const dependencyId of dependencyIds(node, nodeMap)) {
      depth = Math.max(depth, visit(dependencyId) + 1);
    }
    visiting.delete(nodeId);
    depths.set(nodeId, depth);
    return depth;
  };

  for (const node of nodes) {
    visit(node.id);
  }
  return depths;
}

export function buildGraphEdges(nodes: NodeView[]): GraphEdgeSpec[] {
  const nodeIds = new Set(nodes.map((node) => node.id));
  const edges: GraphEdgeSpec[] = [];
  for (const node of nodes) {
    if (node.parentId && nodeIds.has(node.parentId)) {
      edges.push({
        id: `parent:${node.parentId}->${node.id}`,
        source: node.parentId,
        target: node.id,
        kind: 'parent'
      });
    }
    for (const source of node.sources) {
      if (!nodeIds.has(source.nodeId)) {
        continue;
      }
      edges.push({
        id: `source:${source.nodeId}->${node.id}`,
        source: source.nodeId,
        target: node.id,
        kind: 'source'
      });
    }
  }
  return edges;
}

export function getAncestorIds(nodes: NodeView[], nodeId: string): Set<string> {
  const nodeMap = new Map(nodes.map((node) => [node.id, node]));
  const ancestors = new Set<string>();
  const pending = [nodeId];
  while (pending.length > 0) {
    const currentId = pending.pop()!;
    const current = nodeMap.get(currentId);
    if (!current) {
      continue;
    }
    for (const dependencyId of dependencyIds(current, nodeMap)) {
      if (dependencyId !== nodeId && !ancestors.has(dependencyId)) {
        ancestors.add(dependencyId);
        pending.push(dependencyId);
      }
    }
  }
  ancestors.delete(nodeId);
  return ancestors;
}

function sortForLayout(left: NodeView, right: NodeView): number {
  const created = left.createdAt.localeCompare(right.createdAt);
  return created !== 0 ? created : left.id.localeCompare(right.id);
}

function columnX(depth: number): number {
  return depth * (CANVAS_NODE_WIDTH + CANVAS_COLUMN_GAP);
}

function layoutFull(nodes: NodeView[], depths: Map<string, number>): Map<string, GraphPosition> {
  const columns = new Map<number, NodeView[]>();
  for (const node of nodes) {
    const depth = depths.get(node.id) ?? 0;
    const column = columns.get(depth) ?? [];
    column.push(node);
    columns.set(depth, column);
  }
  for (const column of columns.values()) {
    column.sort(sortForLayout);
  }

  const maxRows = Math.max(0, ...[...columns.values()].map((column) => column.length));
  const rowStep = CANVAS_NODE_HEIGHT + CANVAS_ROW_GAP;
  const positions = new Map<string, GraphPosition>();
  for (const [depth, column] of columns) {
    const startY = ((maxRows - column.length) * rowStep) / 2;
    column.forEach((node, index) => {
      positions.set(node.id, {
        x: columnX(depth),
        y: startY + index * rowStep
      });
    });
  }
  return positions;
}

function layoutIncremental(
  nodes: NodeView[],
  depths: Map<string, number>,
  previousPositions: ReadonlyMap<string, GraphPosition>
): Map<string, GraphPosition> {
  const positions = new Map<string, GraphPosition>();
  for (const node of nodes) {
    const previous = previousPositions.get(node.id);
    if (previous) {
      positions.set(node.id, { ...previous });
    }
  }

  const missing = nodes
    .filter((node) => !positions.has(node.id))
    .sort((left, right) => {
      const depthDifference = (depths.get(left.id) ?? 0) - (depths.get(right.id) ?? 0);
      return depthDifference !== 0 ? depthDifference : sortForLayout(left, right);
    });

  for (const node of missing) {
    const depth = depths.get(node.id) ?? 0;
    let y = 0;
    const columnPositions = [...positions.entries()]
      .filter(([nodeId]) => (depths.get(nodeId) ?? 0) === depth)
      .map(([, position]) => position);
    if (columnPositions.length > 0) {
      y = Math.max(...columnPositions.map((position) => position.y + CANVAS_NODE_HEIGHT + CANVAS_ROW_GAP));
    } else if (node.parentId) {
      y = positions.get(node.parentId)?.y ?? 0;
    } else if (node.sources.length > 0) {
      const sourceYs = node.sources
        .map((source) => positions.get(source.nodeId)?.y)
        .filter((value): value is number => value !== undefined);
      if (sourceYs.length > 0) {
        y = sourceYs.reduce((total, value) => total + value, 0) / sourceYs.length;
      }
    }
    positions.set(node.id, { x: columnX(depth), y });
  }
  return positions;
}

export function layoutGraph(
  nodes: NodeView[],
  previousPositions?: ReadonlyMap<string, GraphPosition>
): GraphLayout {
  const depths = computeGraphDepths(nodes);
  const hasReusablePositions = Boolean(
    previousPositions && nodes.some((node) => previousPositions.has(node.id))
  );
  const positions = hasReusablePositions
    ? layoutIncremental(nodes, depths, previousPositions!)
    : layoutFull(nodes, depths);
  return { positions, depths };
}

export function buildOutlineRows(nodes: NodeView[]): OutlineRow[] {
  const depths = computeGraphDepths(nodes);
  const childCounts = new Map<string, number>();
  for (const node of nodes) {
    if (node.parentId) {
      childCounts.set(node.parentId, (childCounts.get(node.parentId) ?? 0) + 1);
    }
  }
  return [...nodes]
    .sort((left, right) => {
      const depthDifference = (depths.get(left.id) ?? 0) - (depths.get(right.id) ?? 0);
      return depthDifference !== 0 ? depthDifference : sortForLayout(left, right);
    })
    .map((node) => ({
      node,
      depth: depths.get(node.id) ?? 0,
      childCount: childCounts.get(node.id) ?? 0,
      sourceTitles: node.sources.map((source) => source.title)
    }));
}

export function highlightedNodeIds(nodes: NodeView[], selectedIds: string[]): Set<string> {
  const highlighted = new Set<string>();
  for (const nodeId of selectedIds) {
    highlighted.add(nodeId);
    for (const ancestorId of getAncestorIds(nodes, nodeId)) {
      highlighted.add(ancestorId);
    }
  }
  return highlighted;
}

export function selectionHasNewMerge(
  nodes: NodeView[],
  previousMergeIds: ReadonlySet<string>
): boolean {
  return nodes.some((node) => node.kind === 'merge' && !previousMergeIds.has(node.id));
}
