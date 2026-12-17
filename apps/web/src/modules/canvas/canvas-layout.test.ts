import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  applyCanvasLayoutChanges,
  canvasConnectionStorageKey,
  canvasLayoutStorageKey,
  readCanvasConnectionLayout,
  readCanvasLayout,
  sanitizeCanvasConnectionLayout,
  sanitizeCanvasLayout,
  writeCanvasConnectionLayout,
  writeCanvasLayout
} from './canvas-layout';
import { CANVAS_NODE_MAX_HEIGHT, CANVAS_NODE_MAX_WIDTH, CANVAS_NODE_MIN_HEIGHT, CANVAS_NODE_MIN_WIDTH } from './graph-model';

const threadId = '00000000-0000-4000-8000-000000000101';

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  window.localStorage.clear();
});

describe('canvas layout storage', () => {
  it('sanitizes malformed entries and clamps node dimensions', () => {
    const layouts = sanitizeCanvasLayout({
      valid: { x: 120, y: -40, width: 9999, height: 1 },
      missing: { x: 1, y: 2, width: 200 },
      nonNumeric: { x: '1', y: 2, width: 200, height: 120 },
      list: []
    });

    expect(layouts).toEqual({
      valid: {
        x: 120,
        y: -40,
        width: CANVAS_NODE_MAX_WIDTH,
        height: CANVAS_NODE_MIN_HEIGHT
      }
    });
    expect(CANVAS_NODE_MIN_WIDTH).toBeLessThan(CANVAS_NODE_MAX_WIDTH);
    expect(CANVAS_NODE_MIN_HEIGHT).toBeLessThan(CANVAS_NODE_MAX_HEIGHT);
  });

  it('round-trips layouts per thread and falls back safely on corrupt data', () => {
    writeCanvasLayout(threadId, {
      nodeA: { x: 320, y: 180, width: 380, height: 250 }
    });

    expect(readCanvasLayout(threadId)).toEqual({
      nodeA: { x: 320, y: 180, width: 380, height: 250 }
    });

    window.localStorage.setItem(canvasLayoutStorageKey(threadId), '{broken');
    expect(readCanvasLayout(threadId)).toEqual({});
  });

  it('keeps a top-left resize position and dimensions in the same change batch', () => {
    const current = new Map([
      ['nodeA', { x: 120, y: 80, width: 238, height: 118 }]
    ]);

    const result = applyCanvasLayoutChanges(current, [
      { id: 'nodeA', type: 'position', position: { x: 90, y: 60 } },
      {
        id: 'nodeA',
        type: 'dimensions',
        dimensions: { width: 268, height: 138 },
        resizing: true
      }
    ]);

    expect(result.changed).toBe(true);
    expect(result.shouldCommit).toBe(false);
    expect(result.layouts.get('nodeA')).toEqual({
      x: 90,
      y: 60,
      width: 268,
      height: 138
    });
  });

  it('commits clamped dimensions when resizing ends and ignores passive measurements', () => {
    const current = new Map([
      ['nodeA', { x: 10, y: 20, width: 238, height: 118 }]
    ]);

    const measurement = applyCanvasLayoutChanges(current, [
      { id: 'nodeA', type: 'dimensions', dimensions: { width: 300, height: 180 } }
    ]);
    expect(measurement.changed).toBe(false);
    expect(measurement.shouldCommit).toBe(false);

    const resized = applyCanvasLayoutChanges(current, [
      {
        id: 'nodeA',
        type: 'dimensions',
        dimensions: { width: 9999, height: 1 },
        resizing: false
      }
    ]);
    expect(resized.changed).toBe(true);
    expect(resized.shouldCommit).toBe(true);
    expect(resized.layouts.get('nodeA')).toEqual({
      x: 10,
      y: 20,
      width: CANVAS_NODE_MAX_WIDTH,
      height: CANVAS_NODE_MIN_HEIGHT
    });
  });

  it('tracks drag positions and commits once dragging ends', () => {
    const current = new Map([
      ['nodeA', { x: 10, y: 20, width: 238, height: 118 }]
    ]);

    const dragging = applyCanvasLayoutChanges(current, [
      { id: 'nodeA', type: 'position', position: { x: 220, y: 140 }, dragging: true }
    ]);
    expect(dragging.changed).toBe(true);
    expect(dragging.shouldCommit).toBe(false);
    expect(dragging.layouts.get('nodeA')).toEqual({
      x: 220,
      y: 140,
      width: 238,
      height: 118
    });

    const stopped = applyCanvasLayoutChanges(dragging.layouts, [
      { id: 'nodeA', type: 'position', position: { x: 250, y: 170 }, dragging: false }
    ]);
    expect(stopped.changed).toBe(true);
    expect(stopped.shouldCommit).toBe(true);
    expect(stopped.layouts.get('nodeA')).toEqual({
      x: 250,
      y: 170,
      width: 238,
      height: 118
    });
  });

  it('sanitizes connection ratios and clamps values to the node edge', () => {
    const layouts = sanitizeCanvasConnectionLayout({
      valid: {
        sourceSide: 'top',
        sourceRatio: 0.25,
        targetSide: 'bottom',
        targetRatio: 1.5
      },
      legacy: { sourceRatio: 0.4, targetRatio: 0.6 },
      invalidSide: {
        sourceSide: 'diagonal',
        sourceRatio: -0.4,
        targetSide: 'left',
        targetRatio: 0.75
      },
      missing: { sourceRatio: 0.2 },
      nonNumeric: { sourceRatio: '0.5', targetRatio: 0.5 },
      list: []
    });

    expect(layouts).toEqual({
      valid: {
        sourceSide: 'top',
        sourceRatio: 0.25,
        targetSide: 'bottom',
        targetRatio: 1
      },
      legacy: {
        sourceSide: 'right',
        sourceRatio: 0.4,
        targetSide: 'left',
        targetRatio: 0.6
      },
      invalidSide: {
        sourceSide: 'right',
        sourceRatio: 0,
        targetSide: 'left',
        targetRatio: 0.75
      }
    });
  });

  it('round-trips connection layouts separately from node layouts', () => {
    writeCanvasConnectionLayout(threadId, {
      'parent:root->branch-a': {
        sourceSide: 'top',
        sourceRatio: 0.2,
        targetSide: 'bottom',
        targetRatio: 0.8
      }
    });

    expect(readCanvasConnectionLayout(threadId)).toEqual({
      'parent:root->branch-a': {
        sourceSide: 'top',
        sourceRatio: 0.2,
        targetSide: 'bottom',
        targetRatio: 0.8
      }
    });
    expect(readCanvasLayout(threadId)).toEqual({});
    expect(canvasConnectionStorageKey(threadId)).not.toBe(canvasLayoutStorageKey(threadId));

    window.localStorage.setItem(canvasConnectionStorageKey(threadId), '{broken');
    expect(readCanvasConnectionLayout(threadId)).toEqual({});
  });
});
