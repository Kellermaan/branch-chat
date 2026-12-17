import {
  clampCanvasNodeHeight,
  clampCanvasNodeWidth,
  type CanvasNodeLayout,
  type GraphNodeSize,
  type GraphPosition
} from './graph-model';

export type CanvasLayoutMap = Record<string, CanvasNodeLayout>;

export interface CanvasLayoutChange {
  id: string;
  type: string;
  position?: GraphPosition;
  dimensions?: GraphNodeSize;
  dragging?: boolean;
  resizing?: boolean;
}

export interface CanvasLayoutChangeResult {
  layouts: Map<string, CanvasNodeLayout>;
  changed: boolean;
  shouldCommit: boolean;
}

const STORAGE_PREFIX = 'branch-chat:canvas-layout:v1:';
const MAX_CANVAS_COORDINATE = 1_000_000;

function clampCoordinate(value: number): number {
  return Math.min(MAX_CANVAS_COORDINATE, Math.max(-MAX_CANVAS_COORDINATE, value));
}

export function canvasLayoutStorageKey(threadId: string): string {
  return `${STORAGE_PREFIX}${threadId}`;
}

export function normalizeCanvasNodeLayout(value: unknown): CanvasNodeLayout | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const candidate = value as Record<string, unknown>;
  const { x, y, width, height } = candidate;
  if (
    typeof x !== 'number' ||
    !Number.isFinite(x) ||
    typeof y !== 'number' ||
    !Number.isFinite(y) ||
    typeof width !== 'number' ||
    !Number.isFinite(width) ||
    typeof height !== 'number' ||
    !Number.isFinite(height)
  ) {
    return null;
  }
  return {
    x: clampCoordinate(x),
    y: clampCoordinate(y),
    width: clampCanvasNodeWidth(width),
    height: clampCanvasNodeHeight(height)
  };
}

export function sanitizeCanvasLayout(value: unknown): CanvasLayoutMap {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  const layouts: CanvasLayoutMap = {};
  for (const [nodeId, rawLayout] of Object.entries(value)) {
    if (!nodeId) {
      continue;
    }
    const layout = normalizeCanvasNodeLayout(rawLayout);
    if (layout) {
      layouts[nodeId] = layout;
    }
  }
  return layouts;
}

export function applyCanvasLayoutChanges(
  currentLayouts: ReadonlyMap<string, CanvasNodeLayout>,
  changes: Iterable<CanvasLayoutChange>
): CanvasLayoutChangeResult {
  const layouts = new Map(currentLayouts);
  let changed = false;
  let shouldCommit = false;

  for (const change of changes) {
    if (change.type === 'position' && change.position) {
      const current = layouts.get(change.id);
      if (current) {
        layouts.set(change.id, {
          ...current,
          x: change.position.x,
          y: change.position.y
        });
        changed = true;
      }
      if (change.dragging === false) {
        shouldCommit = true;
      }
      continue;
    }

    if (change.type === 'dimensions' && change.dimensions && change.resizing !== undefined) {
      const current = layouts.get(change.id);
      if (current) {
        layouts.set(change.id, {
          ...current,
          width: clampCanvasNodeWidth(change.dimensions.width),
          height: clampCanvasNodeHeight(change.dimensions.height)
        });
        changed = true;
      }
      if (change.resizing === false) {
        shouldCommit = true;
      }
    }
  }

  return { layouts, changed, shouldCommit };
}

export function readCanvasLayout(threadId: string): CanvasLayoutMap {
  if (!threadId || typeof window === 'undefined') {
    return {};
  }
  try {
    const stored = window.localStorage.getItem(canvasLayoutStorageKey(threadId));
    return stored ? sanitizeCanvasLayout(JSON.parse(stored)) : {};
  } catch {
    return {};
  }
}

export function writeCanvasLayout(threadId: string, layouts: CanvasLayoutMap): void {
  if (!threadId || typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(
      canvasLayoutStorageKey(threadId),
      JSON.stringify(sanitizeCanvasLayout(layouts))
    );
  } catch {
    // Canvas layout is a local view preference; storage failures must not block editing.
  }
}
