import type { NodeView } from '@branch-chat/shared';

export const CANVAS_NODE_WIDTH = 238;
export const CANVAS_NODE_HEIGHT = 118;
export const CANVAS_NODE_MIN_WIDTH = 180;
export const CANVAS_NODE_MIN_HEIGHT = 108;
export const CANVAS_NODE_MAX_WIDTH = 560;
export const CANVAS_NODE_MAX_HEIGHT = 480;
export const CANVAS_COLUMN_GAP = 92;
export const CANVAS_ROW_GAP = 30;
export const CANVAS_CONNECTION_HANDLE_SIZE = 10;

const CANVAS_CONNECTION_RATIO_PRECISION = 10_000;

export interface GraphPosition {
  x: number;
  y: number;
}

export interface GraphNodeSize {
  width: number;
  height: number;
}

export interface GraphViewport {
  x: number;
  y: number;
  zoom: number;
  width: number;
  height: number;
}

export interface CanvasNodeLayout extends GraphPosition, GraphNodeSize {}

export type CanvasNodeContentDensity = 'compact' | 'standard' | 'expanded' | 'detailed';

export interface CanvasNodeContent {
  title: string;
  question: string;
  answer: string;
}

export interface CanvasNodeContentPlan {
  titleLines: number;
  questionLines: number;
  answerLines: number;
}

const CANVAS_NODE_HORIZONTAL_CHROME = 24;
const CANVAS_NODE_VERTICAL_CHROME = 64;
const CANVAS_NODE_TITLE_FONT_SIZE = 13;
const CANVAS_NODE_TEXT_FONT_SIZE = 11;
const CANVAS_NODE_TITLE_LINE_HEIGHT = 18;
const CANVAS_NODE_TEXT_LINE_HEIGHT = 16;
const CANVAS_NODE_CONTENT_GAP = 4;
const CANVAS_NODE_MAX_TITLE_LINES = 4;
const CANVAS_NODE_MAX_QUESTION_LINES = 3;
const CANVAS_NODE_MAX_ANSWER_LINES = 20;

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

export type CanvasConnectionRole = 'source' | 'target';
export type CanvasConnectionSide = 'top' | 'right' | 'bottom' | 'left';

export const DEFAULT_SOURCE_CONNECTION_SIDE: CanvasConnectionSide = 'right';
export const DEFAULT_TARGET_CONNECTION_SIDE: CanvasConnectionSide = 'left';

export interface GraphEdgeConnectionLayout {
  sourceSide: CanvasConnectionSide;
  sourceRatio: number;
  targetSide: CanvasConnectionSide;
  targetRatio: number;
}

export interface CanvasConnectionPoint {
  side: CanvasConnectionSide;
  ratio: number;
}

export interface CanvasConnectionNodeRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface CanvasConnectionHandleBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OutlineRow {
  node: NodeView;
  depth: number;
  childCount: number;
  sourceTitles: string[];
}

export function clampCanvasNodeWidth(width: number): number {
  return Math.min(CANVAS_NODE_MAX_WIDTH, Math.max(CANVAS_NODE_MIN_WIDTH, Math.round(width)));
}

export function clampCanvasNodeHeight(height: number): number {
  return Math.min(CANVAS_NODE_MAX_HEIGHT, Math.max(CANVAS_NODE_MIN_HEIGHT, Math.round(height)));
}

export function clampCanvasConnectionRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) {
    return 0.5;
  }
  const clamped = Math.min(1, Math.max(0, ratio));
  return Math.round(clamped * CANVAS_CONNECTION_RATIO_PRECISION) / CANVAS_CONNECTION_RATIO_PRECISION;
}

export function normalizeCanvasConnectionSide(
  value: unknown,
  fallback: CanvasConnectionSide
): CanvasConnectionSide {
  return value === 'top' || value === 'right' || value === 'bottom' || value === 'left'
    ? value
    : fallback;
}

export function canvasConnectionHandleId(role: CanvasConnectionRole, edgeId: string): string {
  return `${role}:${edgeId}`;
}

export function canvasConnectionHandleBounds(
  nodeSize: GraphNodeSize,
  side: CanvasConnectionSide,
  ratio: number
): CanvasConnectionHandleBounds {
  const halfHandle = CANVAS_CONNECTION_HANDLE_SIZE / 2;
  const normalizedRatio = clampCanvasConnectionRatio(ratio);
  const width = CANVAS_CONNECTION_HANDLE_SIZE;
  const height = CANVAS_CONNECTION_HANDLE_SIZE;

  if (side === 'top') {
    return {
      x: nodeSize.width * normalizedRatio - halfHandle,
      y: -halfHandle,
      width,
      height
    };
  }
  if (side === 'bottom') {
    return {
      x: nodeSize.width * normalizedRatio - halfHandle,
      y: nodeSize.height - halfHandle,
      width,
      height
    };
  }
  return {
    x: side === 'right' ? nodeSize.width - halfHandle : -halfHandle,
    y: nodeSize.height * normalizedRatio - halfHandle,
    width,
    height
  };
}

export function canvasConnectionPointFromPointer(
  pointerX: number,
  pointerY: number,
  rect: CanvasConnectionNodeRect
): CanvasConnectionPoint {
  if (rect.width <= 0 || rect.height <= 0) {
    return { side: DEFAULT_SOURCE_CONNECTION_SIDE, ratio: 0.5 };
  }
  const relativeX = (pointerX - rect.left) / rect.width;
  const relativeY = (pointerY - rect.top) / rect.height;
  const horizontalDistance = Math.abs(relativeX - 0.5);
  const verticalDistance = Math.abs(relativeY - 0.5);

  if (horizontalDistance >= verticalDistance) {
    return {
      side: relativeX >= 0.5 ? 'right' : 'left',
      ratio: clampCanvasConnectionRatio(relativeY)
    };
  }
  return {
    side: relativeY >= 0.5 ? 'bottom' : 'top',
    ratio: clampCanvasConnectionRatio(relativeX)
  };
}

export function defaultGraphEdgeConnections(
  edges: GraphEdgeSpec[]
): Map<string, GraphEdgeConnectionLayout> {
  const outgoing = new Map<string, GraphEdgeSpec[]>();
  const incoming = new Map<string, GraphEdgeSpec[]>();
  for (const edge of edges) {
    const outgoingEdges = outgoing.get(edge.source) ?? [];
    outgoingEdges.push(edge);
    outgoing.set(edge.source, outgoingEdges);
    const incomingEdges = incoming.get(edge.target) ?? [];
    incomingEdges.push(edge);
    incoming.set(edge.target, incomingEdges);
  }

  const sourceRatios = new Map<string, number>();
  for (const group of outgoing.values()) {
    group.forEach((edge, index) => {
      sourceRatios.set(edge.id, (index + 1) / (group.length + 1));
    });
  }

  const targetRatios = new Map<string, number>();
  for (const group of incoming.values()) {
    group.forEach((edge, index) => {
      targetRatios.set(edge.id, (index + 1) / (group.length + 1));
    });
  }

  const connections = new Map<string, GraphEdgeConnectionLayout>();
  for (const edge of edges) {
    connections.set(edge.id, {
      sourceSide: DEFAULT_SOURCE_CONNECTION_SIDE,
      sourceRatio: sourceRatios.get(edge.id) ?? 0.5,
      targetSide: DEFAULT_TARGET_CONNECTION_SIDE,
      targetRatio: targetRatios.get(edge.id) ?? 0.5
    });
  }
  return connections;
}

export function canvasNodeContentDensity(width: number, height: number): CanvasNodeContentDensity {
  if (height < 112) {
    return 'compact';
  }
  if (height >= 236 || (width >= 420 && height >= 200)) {
    return 'detailed';
  }
  if (height >= 168 || (width >= 360 && height >= 140)) {
    return 'expanded';
  }
  return 'standard';
}

function estimatedTextLines(
  text: string,
  availableWidth: number,
  fontSize: number,
  maxLines: number
): number {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized || maxLines <= 0) {
    return 0;
  }

  let lineWidth = 0;
  let lines = 1;
  for (const character of normalized) {
    const codePoint = character.codePointAt(0) ?? 0;
    const characterWidth =
      character === ' '
        ? fontSize * 0.32
        : codePoint >= 0x2e80
          ? fontSize
          : fontSize * 0.6;
    if (lineWidth > 0 && lineWidth + characterWidth > availableWidth) {
      lines += 1;
      lineWidth = characterWidth;
      if (lines >= maxLines) {
        return maxLines;
      }
      continue;
    }
    lineWidth += characterWidth;
  }
  return Math.min(lines, maxLines);
}

export function planCanvasNodeContent(
  width: number,
  height: number,
  content: CanvasNodeContent
): CanvasNodeContentPlan {
  const availableWidth = Math.max(1, width - CANVAS_NODE_HORIZONTAL_CHROME);
  const availableHeight = Math.max(0, height - CANVAS_NODE_VERTICAL_CHROME);
  const blocks = [
    {
      key: 'title' as const,
      needed: estimatedTextLines(
        content.title,
        availableWidth,
        CANVAS_NODE_TITLE_FONT_SIZE,
        CANVAS_NODE_MAX_TITLE_LINES
      ),
      lineHeight: CANVAS_NODE_TITLE_LINE_HEIGHT,
      lines: 0
    },
    {
      key: 'question' as const,
      needed: estimatedTextLines(
        content.question,
        availableWidth,
        CANVAS_NODE_TEXT_FONT_SIZE,
        CANVAS_NODE_MAX_QUESTION_LINES
      ),
      lineHeight: CANVAS_NODE_TEXT_LINE_HEIGHT,
      lines: 0
    },
    {
      key: 'answer' as const,
      needed: estimatedTextLines(
        content.answer,
        availableWidth,
        CANVAS_NODE_TEXT_FONT_SIZE,
        CANVAS_NODE_MAX_ANSWER_LINES
      ),
      lineHeight: CANVAS_NODE_TEXT_LINE_HEIGHT,
      lines: 0
    }
  ];

  let remainingHeight = availableHeight;
  let visibleBlocks = 0;
  for (const block of blocks) {
    if (block.needed === 0) {
      continue;
    }
    const cost = block.lineHeight + (visibleBlocks > 0 ? CANVAS_NODE_CONTENT_GAP : 0);
    if (remainingHeight < cost) {
      continue;
    }
    block.lines = 1;
    remainingHeight -= cost;
    visibleBlocks += 1;
  }

  const addLines = (key: 'title' | 'question' | 'answer', cap: number) => {
    const block = blocks.find((candidate) => candidate.key === key);
    if (!block || block.lines === 0) {
      return;
    }
    while (block.lines < cap && remainingHeight >= block.lineHeight) {
      block.lines += 1;
      remainingHeight -= block.lineHeight;
    }
  };

  const [titleBlock, questionBlock, answerBlock] = blocks;
  addLines('title', Math.min(titleBlock.needed, 2));
  addLines('question', Math.min(questionBlock.needed, 2));
  addLines('answer', Math.min(answerBlock.needed, 4));
  addLines('title', titleBlock.needed);
  addLines('question', questionBlock.needed);
  addLines('answer', answerBlock.needed);

  return {
    titleLines: titleBlock.lines,
    questionLines: questionBlock.lines,
    answerLines: answerBlock.lines
  };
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

function nodeSize(nodeId: string, sizes?: ReadonlyMap<string, GraphNodeSize>): GraphNodeSize {
  return sizes?.get(nodeId) ?? { width: CANVAS_NODE_WIDTH, height: CANVAS_NODE_HEIGHT };
}

function columnPositionsByDepth(
  nodes: NodeView[],
  depths: Map<string, number>,
  sizes?: ReadonlyMap<string, GraphNodeSize>
): Map<number, number> {
  const columnWidths = new Map<number, number>();
  for (const node of nodes) {
    const depth = depths.get(node.id) ?? 0;
    const width = nodeSize(node.id, sizes).width;
    columnWidths.set(depth, Math.max(columnWidths.get(depth) ?? 0, width));
  }

  const xByDepth = new Map<number, number>();
  const maxDepth = Math.max(0, ...depths.values());
  let x = 0;
  for (let depth = 0; depth <= maxDepth; depth += 1) {
    xByDepth.set(depth, x);
    x += (columnWidths.get(depth) ?? CANVAS_NODE_WIDTH) + CANVAS_COLUMN_GAP;
  }
  return xByDepth;
}

function layoutFull(
  nodes: NodeView[],
  depths: Map<string, number>,
  sizes?: ReadonlyMap<string, GraphNodeSize>
): Map<string, GraphPosition> {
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

  const xByDepth = columnPositionsByDepth(nodes, depths, sizes);
  const columnHeights = new Map<number, number>();
  for (const [depth, column] of columns) {
    const height = column.reduce(
      (total, node, index) => total + nodeSize(node.id, sizes).height + (index > 0 ? CANVAS_ROW_GAP : 0),
      0
    );
    columnHeights.set(depth, height);
  }
  const maxColumnHeight = Math.max(0, ...columnHeights.values());
  const positions = new Map<string, GraphPosition>();
  for (const [depth, column] of columns) {
    let y = (maxColumnHeight - (columnHeights.get(depth) ?? 0)) / 2;
    for (const node of column) {
      positions.set(node.id, {
        x: xByDepth.get(depth) ?? 0,
        y
      });
      y += nodeSize(node.id, sizes).height + CANVAS_ROW_GAP;
    }
  }
  return positions;
}

function layoutIncremental(
  nodes: NodeView[],
  depths: Map<string, number>,
  previousPositions: ReadonlyMap<string, GraphPosition>,
  sizes?: ReadonlyMap<string, GraphNodeSize>,
  viewport?: GraphViewport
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

  const xByDepth = columnPositionsByDepth(nodes, depths, sizes);
  for (const node of missing) {
    const depth = depths.get(node.id) ?? 0;
    const size = nodeSize(node.id, sizes);
    if (isRootNode(node) && viewport) {
      const rootPosition = placeRootIncrementalPosition(size, positions, sizes, viewport);
      if (rootPosition) {
        positions.set(node.id, rootPosition);
        continue;
      }
    }
    const preferred = preferredIncrementalPosition(node, depth, size, positions, xByDepth, sizes);
    positions.set(node.id, findIncrementalPosition(preferred, size, positions, sizes));
  }
  return positions;
}

type NodeRect = GraphPosition & GraphNodeSize;

function nodeRect(
  nodeId: string,
  position: GraphPosition,
  sizes?: ReadonlyMap<string, GraphNodeSize>
): NodeRect {
  return { x: position.x, y: position.y, ...nodeSize(nodeId, sizes) };
}

function rectsOverlap(left: NodeRect, right: NodeRect): boolean {
  return (
    left.x < right.x + right.width &&
    left.x + left.width > right.x &&
    left.y < right.y + right.height + CANVAS_ROW_GAP &&
    left.y + left.height + CANVAS_ROW_GAP > right.y
  );
}

function rectsOverlapWithGap(left: NodeRect, right: NodeRect, gap: number): boolean {
  return (
    left.x < right.x + right.width + gap &&
    left.x + left.width + gap > right.x &&
    left.y < right.y + right.height + gap &&
    left.y + left.height + gap > right.y
  );
}

interface PositionBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function isRootNode(node: NodeView): boolean {
  return node.kind === 'message' && !node.parentId && node.sources.length === 0;
}

function visibleFlowBounds(viewport: GraphViewport): NodeRect | null {
  if (
    !Number.isFinite(viewport.x) ||
    !Number.isFinite(viewport.y) ||
    !Number.isFinite(viewport.zoom) ||
    !Number.isFinite(viewport.width) ||
    !Number.isFinite(viewport.height) ||
    viewport.zoom <= 0 ||
    viewport.width <= 0 ||
    viewport.height <= 0
  ) {
    return null;
  }
  return {
    x: -viewport.x / viewport.zoom,
    y: -viewport.y / viewport.zoom,
    width: viewport.width / viewport.zoom,
    height: viewport.height / viewport.zoom
  };
}

function rootPositionBounds(bounds: NodeRect, size: GraphNodeSize): PositionBounds | null {
  if (size.width > bounds.width || size.height > bounds.height) {
    return null;
  }
  const horizontalPadding = Math.min(CANVAS_ROW_GAP, (bounds.width - size.width) / 2);
  const verticalPadding = Math.min(CANVAS_ROW_GAP, (bounds.height - size.height) / 2);
  return {
    minX: bounds.x + horizontalPadding,
    maxX: bounds.x + bounds.width - size.width - horizontalPadding,
    minY: bounds.y + verticalPadding,
    maxY: bounds.y + bounds.height - size.height - verticalPadding
  };
}

function findNearestFreePosition(
  preferred: GraphPosition,
  size: GraphNodeSize,
  placed: ReadonlyMap<string, GraphPosition>,
  sizes: ReadonlyMap<string, GraphNodeSize> | undefined,
  bounds: PositionBounds | null
): GraphPosition | null {
  const allObstacles = [...placed.entries()].map(([nodeId, position]) =>
    nodeRect(nodeId, position, sizes)
  );
  const obstacles = bounds
    ? allObstacles.filter(
        (rect) =>
          rect.x < bounds.maxX + size.width + CANVAS_ROW_GAP &&
          rect.x + rect.width + CANVAS_ROW_GAP > bounds.minX &&
          rect.y < bounds.maxY + size.height + CANVAS_ROW_GAP &&
          rect.y + rect.height + CANVAS_ROW_GAP > bounds.minY
      )
    : allObstacles;

  const isFree = (candidate: GraphPosition): boolean => {
    const candidateRect: NodeRect = { ...candidate, ...size };
    return obstacles.every(
      (rect) => !rectsOverlapWithGap(candidateRect, rect, CANVAS_ROW_GAP)
    );
  };

  if (isFree(preferred)) {
    return preferred;
  }

  const xValues = new Set<number>([preferred.x]);
  const yValues = new Set<number>([preferred.y]);
  if (bounds) {
    xValues.add(bounds.minX);
    xValues.add(bounds.maxX);
    yValues.add(bounds.minY);
    yValues.add(bounds.maxY);
  }

  const addIfAllowed = (values: Set<number>, value: number, min?: number, max?: number) => {
    if (min === undefined || max === undefined || (value >= min && value <= max)) {
      values.add(value);
    }
  };
  for (const rect of obstacles) {
    addIfAllowed(xValues, rect.x - size.width - CANVAS_ROW_GAP, bounds?.minX, bounds?.maxX);
    addIfAllowed(xValues, rect.x + rect.width + CANVAS_ROW_GAP, bounds?.minX, bounds?.maxX);
    addIfAllowed(yValues, rect.y - size.height - CANVAS_ROW_GAP, bounds?.minY, bounds?.maxY);
    addIfAllowed(yValues, rect.y + rect.height + CANVAS_ROW_GAP, bounds?.minY, bounds?.maxY);
  }

  const sortCandidates = (values: Set<number>, target: number) =>
    [...values].sort((left, right) => {
      const distance = Math.abs(left - target) - Math.abs(right - target);
      return distance !== 0 ? distance : left - right;
    });
  const xCandidates = sortCandidates(xValues, preferred.x);
  const yCandidates = sortCandidates(yValues, preferred.y);
  let best: GraphPosition | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const x of xCandidates) {
    const dx = x - preferred.x;
    if (dx * dx >= bestDistance) {
      break;
    }
    for (const y of yCandidates) {
      const dy = y - preferred.y;
      const distance = dx * dx + dy * dy;
      if (distance >= bestDistance) {
        break;
      }
      const candidate = { x, y };
      if (!isFree(candidate)) {
        continue;
      }
      best = candidate;
      bestDistance = distance;
      break;
    }
  }
  return best;
}

function placeRootIncrementalPosition(
  size: GraphNodeSize,
  positions: ReadonlyMap<string, GraphPosition>,
  sizes: ReadonlyMap<string, GraphNodeSize> | undefined,
  viewport: GraphViewport
): GraphPosition | null {
  const visibleBounds = visibleFlowBounds(viewport);
  if (!visibleBounds) {
    return null;
  }
  const preferred = {
    x: visibleBounds.x + (visibleBounds.width - size.width) / 2,
    y: visibleBounds.y + (visibleBounds.height - size.height) / 2
  };
  const positionBounds = rootPositionBounds(visibleBounds, size);
  const bounded = positionBounds
    ? findNearestFreePosition(preferred, size, positions, sizes, positionBounds)
    : null;
  return bounded ?? findNearestFreePosition(preferred, size, positions, sizes, null) ?? preferred;
}

function findIncrementalPosition(
  preferred: GraphPosition,
  size: GraphNodeSize,
  placed: ReadonlyMap<string, GraphPosition>,
  sizes?: ReadonlyMap<string, GraphNodeSize>
): GraphPosition {
  const isFree = (y: number) => {
    const candidate: NodeRect = { x: preferred.x, y, ...size };
    for (const [nodeId, position] of placed) {
      if (rectsOverlap(candidate, nodeRect(nodeId, position, sizes))) {
        return false;
      }
    }
    return true;
  };

  if (isFree(preferred.y)) {
    return preferred;
  }

  const candidates = new Set<number>([preferred.y]);
  for (const [nodeId, position] of placed) {
    const other = nodeRect(nodeId, position, sizes);
    const horizontallyOverlaps =
      preferred.x < other.x + other.width && preferred.x + size.width > other.x;
    if (!horizontallyOverlaps) {
      continue;
    }
    candidates.add(other.y - size.height - CANVAS_ROW_GAP);
    candidates.add(other.y + other.height + CANVAS_ROW_GAP);
  }

  let bestY = preferred.y;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const y of candidates) {
    if (!isFree(y)) {
      continue;
    }
    const distance = Math.abs(y - preferred.y);
    if (distance < bestDistance || (distance === bestDistance && y > bestY)) {
      bestY = y;
      bestDistance = distance;
    }
  }
  return { x: preferred.x, y: bestY };
}

function preferredIncrementalPosition(
  node: NodeView,
  depth: number,
  size: GraphNodeSize,
  positions: ReadonlyMap<string, GraphPosition>,
  xByDepth: Map<number, number>,
  sizes?: ReadonlyMap<string, GraphNodeSize>
): GraphPosition {
  if (node.parentId) {
    const parentPosition = positions.get(node.parentId);
    if (parentPosition) {
      const parentSize = nodeSize(node.parentId, sizes);
      return {
        x: parentPosition.x + parentSize.width + CANVAS_COLUMN_GAP,
        y: parentPosition.y + (parentSize.height - size.height) / 2
      };
    }
  }
  if (node.sources.length > 0) {
    const sourceRects = node.sources
      .map((source) => {
        const position = positions.get(source.nodeId);
        return position ? nodeRect(source.nodeId, position, sizes) : null;
      })
      .filter((rect): rect is NodeRect => rect !== null);
    if (sourceRects.length > 0) {
      const rightEdge = Math.max(...sourceRects.map((rect) => rect.x + rect.width));
      const centerY =
        sourceRects.reduce((total, rect) => total + rect.y + rect.height / 2, 0) / sourceRects.length;
      return {
        x: rightEdge + CANVAS_COLUMN_GAP,
        y: centerY - size.height / 2
      };
    }
  }
  return { x: xByDepth.get(depth) ?? 0, y: 0 };
}

export function layoutGraph(
  nodes: NodeView[],
  previousPositions?: ReadonlyMap<string, GraphPosition>,
  sizes?: ReadonlyMap<string, GraphNodeSize>,
  viewport?: GraphViewport
): GraphLayout {
  const depths = computeGraphDepths(nodes);
  const hasReusablePositions = Boolean(
    previousPositions && nodes.some((node) => previousPositions.has(node.id))
  );
  const positions = hasReusablePositions
    ? layoutIncremental(nodes, depths, previousPositions!, sizes, viewport)
    : layoutFull(nodes, depths, sizes);
  return { positions, depths };
}

export function outlineChildrenByNode(nodes: NodeView[]): Map<string, string[]> {
  const nodeMap = new Map(nodes.map((node) => [node.id, node]));
  const childrenByNode = new Map<string, string[]>();
  for (const node of nodes) {
    for (const dependencyId of new Set(dependencyIds(node, nodeMap))) {
      const children = childrenByNode.get(dependencyId);
      if (children) {
        children.push(node.id);
      } else {
        childrenByNode.set(dependencyId, [node.id]);
      }
    }
  }
  return childrenByNode;
}

export function buildOutlineRows(nodes: NodeView[]): OutlineRow[] {
  const depths = computeGraphDepths(nodes);
  const childrenByNode = outlineChildrenByNode(nodes);
  return [...nodes]
    .sort((left, right) => {
      const depthDifference = (depths.get(left.id) ?? 0) - (depths.get(right.id) ?? 0);
      return depthDifference !== 0 ? depthDifference : sortForLayout(left, right);
    })
    .map((node) => ({
      node,
      depth: depths.get(node.id) ?? 0,
      childCount: childrenByNode.get(node.id)?.length ?? 0,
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
