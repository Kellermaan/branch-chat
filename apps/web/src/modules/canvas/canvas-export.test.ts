import { describe, expect, it } from 'vitest';
import type { NodeView } from '@branch-chat/shared';
import {
  buildCanvasExportDocument,
  canvasExportFilename,
  renderCanvasExportPdf,
  renderCanvasExportSvg,
  type CanvasExportDocument,
  type CanvasExportInput
} from './canvas-export';
import type {
  CanvasNodeLayout,
  GraphEdgeConnectionLayout,
  GraphEdgeSpec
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
    createdAt: '2026-12-17T00:00:00.000Z',
    updatedAt: '2026-12-17T00:00:00.000Z',
    startedAt: null,
    completedAt: null,
    sources: [],
    ...overrides
  };
}

function layout(
  x: number,
  y: number,
  width = 238,
  height = 118
): CanvasNodeLayout {
  return { x, y, width, height };
}

function connection(
  overrides: Partial<GraphEdgeConnectionLayout> = {}
): GraphEdgeConnectionLayout {
  return {
    sourceSide: 'right',
    sourceRatio: 0.5,
    targetSide: 'left',
    targetRatio: 0.5,
    ...overrides
  };
}

function input(overrides: Partial<CanvasExportInput> = {}): CanvasExportInput {
  const root = node('root');
  const child = node('child', { parentId: 'root' });
  const edges: GraphEdgeSpec[] = [
    { id: 'parent:root->child', source: 'root', target: 'child', kind: 'parent' }
  ];
  return {
    nodes: [root, child],
    layouts: new Map([
      ['root', layout(0, 0)],
      ['child', layout(330, 0)]
    ]),
    edges,
    connections: new Map([['parent:root->child', connection()]]),
    selectedIds: [],
    highlightedIds: new Set(),
    viewport: { x: 0, y: 0, zoom: 1, width: 800, height: 400 },
    ...overrides
  };
}

function nodeTexts(document: CanvasExportDocument): string[] {
  return document.nodes.flatMap((graphic) =>
    graphic.body.flatMap((command) => (command.kind === 'text' ? [command.text] : []))
  );
}

function pdfContentStream(pdf: string): string {
  return pdf.slice(pdf.indexOf('stream\n') + 'stream\n'.length, pdf.indexOf('\nendstream'));
}

describe('canvas vector export', () => {
  it('projects viewport coordinates and includes only intersecting nodes', () => {
    const root = node('root');
    const child = node('child', { parentId: 'root' });
    const far = node('far');
    const document = buildCanvasExportDocument({
      nodes: [root, child, far],
      layouts: new Map([
        ['root', layout(0, 0)],
        ['child', layout(450, 420)],
        ['far', layout(1500, 500)]
      ]),
      edges: [{ id: 'parent:root->child', source: 'root', target: 'child', kind: 'parent' }],
      connections: new Map([['parent:root->child', connection()]]),
      selectedIds: [],
      highlightedIds: new Set(),
      viewport: { x: -200, y: -200, zoom: 0.5, width: 400, height: 300 }
    });

    expect(document.nodes).toHaveLength(1);
    expect(document.nodes[0].clip).toEqual({
      x: 25,
      y: 10,
      width: 119,
      height: 59,
      radius: 3.5
    });
    expect(document.edges).toHaveLength(1);
  });

  it('includes an edge that crosses the viewport while excluding off-screen edges', () => {
    const source = node('source');
    const target = node('target', { parentId: 'source' });
    const base = {
      nodes: [source, target],
      layouts: new Map([
        ['source', layout(-100, 500)],
        ['target', layout(2000, 500)]
      ]),
      edges: [{ id: 'parent:source->target', source: 'source', target: 'target', kind: 'parent' as const }],
      connections: new Map([['parent:source->target', connection()]]),
      selectedIds: [],
      highlightedIds: new Set<string>()
    };

    const crossing = buildCanvasExportDocument({
      ...base,
      viewport: { x: -500, y: -400, zoom: 1, width: 800, height: 300 }
    });
    expect(crossing.nodes).toHaveLength(0);
    expect(crossing.edges).toHaveLength(1);

    const offscreen = buildCanvasExportDocument({
      ...base,
      viewport: { x: -500, y: -900, zoom: 1, width: 800, height: 300 }
    });
    expect(offscreen.nodes).toHaveLength(0);
    expect(offscreen.edges).toHaveLength(0);
  });

  it('uses connection sides and ratios when drawing exported edge paths', () => {
    const defaultDocument = buildCanvasExportDocument(input());
    const rerouted = buildCanvasExportDocument(
      input({
        connections: new Map([
          [
            'parent:root->child',
            connection({
              sourceSide: 'bottom',
              sourceRatio: 0.25,
              targetSide: 'top',
              targetRatio: 0.75
            })
          ]
        ])
      })
    );

    expect(rerouted.edges[0].path[0]).toEqual({ type: 'M', x: 59.5, y: 118 });
    expect(rerouted.edges[0].arrow[0]).toEqual({ type: 'M', x: 508.5, y: 0 });
    expect(rerouted.edges[0].path).not.toEqual(defaultDocument.edges[0].path);
  });

  it('keeps resized content visibility and selected, ancestor, and dimmed states', () => {
    const root = node('root');
    const child = node('child', {
      parentId: 'root',
      answer: '## Result\n\n**Bold** text and <script>alert(1)</script>\n\n- First item'
    });
    const sibling = node('sibling', { parentId: 'root' });
    const small = buildCanvasExportDocument({
      nodes: [child],
      layouts: new Map([['child', layout(0, 0, 238, 108)]]),
      edges: [],
      connections: new Map(),
      selectedIds: [],
      highlightedIds: new Set(),
      viewport: { x: 0, y: 0, zoom: 1, width: 400, height: 200 }
    });
    const large = buildCanvasExportDocument({
      nodes: [child],
      layouts: new Map([['child', layout(0, 0, 380, 300)]]),
      edges: [],
      connections: new Map(),
      selectedIds: [],
      highlightedIds: new Set(),
      viewport: { x: 0, y: 0, zoom: 1, width: 400, height: 400 }
    });

    expect(nodeTexts(small)).not.toContain('Result');
    const largeText = nodeTexts(large).join('\n');
    expect(largeText).toContain('Result');
    expect(largeText).toContain('Bold text and');
    expect(largeText).toContain('- First item');
    expect(largeText).not.toContain('##');
    expect(largeText).not.toContain('**');
    expect(largeText).not.toContain('<script');

    const states = buildCanvasExportDocument({
      nodes: [root, child, sibling],
      layouts: new Map([
        ['root', layout(0, 0)],
        ['child', layout(330, 0)],
        ['sibling', layout(330, 180)]
      ]),
      edges: [],
      connections: new Map(),
      selectedIds: ['child'],
      highlightedIds: new Set(['root', 'child']),
      viewport: { x: 0, y: 0, zoom: 1, width: 800, height: 400 }
    });

    expect(states.nodes[0].opacity).toBe(1);
    expect(states.nodes[0].body[0]).toMatchObject({ kind: 'rect', fill: '#f7fbfa' });
    expect(states.nodes[0].border.stroke).toBe('#72b8ae');
    expect(states.nodes[1].body[0]).toMatchObject({ kind: 'rect', fill: '#f8fcfb' });
    expect(states.nodes[1].border.stroke).toBe('#0f766e');
    expect(states.nodes[2].opacity).toBe(0.34);
    expect(states.nodes[2].body[0]).toMatchObject({ kind: 'rect', fill: '#ffffff' });
    expect(states.nodes[2].border.stroke).toBe('#c8d6d9');
  });

  it('renders a clipped SVG with sanitized vector text and no raster or control elements', () => {
    const root = node('root', {
      answer: '## Result\n\n**Bold** text and <script>alert(1)</script>\n\n- First item'
    });
    const document = buildCanvasExportDocument(
      input({
        nodes: [root],
        layouts: new Map([['root', layout(0, 0, 380, 300)]]),
        edges: [],
        connections: new Map(),
        selectedIds: ['root'],
        highlightedIds: new Set(['root'])
      }),
      'A & B <Canvas>'
    );
    const svg = renderCanvasExportSvg(document);

    expect(svg.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400"');
    expect(svg).toContain(
      '<clipPath id="canvas-viewport-clip"><rect x="0" y="0" width="800" height="400"/></clipPath>'
    );
    expect(svg).toContain('clip-path="url(#canvas-viewport-clip)"');
    expect(svg).toContain('<text');
    expect(svg).toContain('A &amp; B &lt;Canvas&gt;');
    expect(svg).toContain('Result');
    expect(svg).toContain('- First item');
    expect(svg).not.toMatch(/<script|<image|onerror|javascript:|canvas-node-handle|canvas-controls/i);
  });

  it('renders a valid vector PDF with viewport clipping, CJK text, and isolated edge dashes', () => {
    const root = node('root');
    const generating = node('generating', { parentId: 'root', status: 'generating' });
    const completed = node('completed', { parentId: 'root' });
    const document = buildCanvasExportDocument({
      nodes: [root, generating, completed],
      layouts: new Map([
        ['root', layout(0, 0)],
        ['generating', layout(330, 0)],
        ['completed', layout(330, 180)]
      ]),
      edges: [
        { id: 'parent:root->generating', source: 'root', target: 'generating', kind: 'parent' },
        { id: 'parent:root->completed', source: 'root', target: 'completed', kind: 'parent' }
      ],
      connections: new Map([
        ['parent:root->generating', connection()],
        ['parent:root->completed', connection()]
      ]),
      selectedIds: [],
      highlightedIds: new Set(),
      viewport: { x: 0, y: 0, zoom: 1, width: 800, height: 400 }
    });
    const pdf = renderCanvasExportPdf(document);
    const content = pdfContentStream(pdf);

    expect(pdf.startsWith('%PDF-1.4\n')).toBe(true);
    expect(pdf.endsWith('%%EOF\n')).toBe(true);
    expect(pdf).toContain('/MediaBox [0 0 800 400]');
    expect(pdf).toContain('/BaseFont /STSong-Light');
    expect(pdf).toContain('/Encoding /UniGB-UCS2-H');
    expect(content).toContain('0 0 800 400 re W n');
    expect(content).toContain('[6 4] 0 d');
    expect(content).toContain('[] 0 d');
    expect(content).toMatch(/\[6 4\] 0 d[\s\S]*?\nQ\nq[\s\S]*?\[\] 0 d/);
    expect(content).toContain('BT /F2');
    expect(pdf).not.toContain('/Subtype /Image');
    expect(pdf).not.toContain('/XObject');
    expect(pdf).not.toMatch(/\nBI\n/);

    const xref = pdf.match(/xref\n0 (\d+)\n([\s\S]*?)trailer/);
    expect(xref).not.toBeNull();
    const lines = xref![2].trimEnd().split('\n');
    expect(lines).toHaveLength(Number(xref![1]));
    for (let index = 1; index < lines.length; index += 1) {
      const offset = Number(lines[index].slice(0, 10));
      const objectHeader = `${index} 0 obj`;
      expect(pdf.slice(offset, offset + objectHeader.length)).toBe(objectHeader);
    }
    const startxref = Number(pdf.match(/startxref\n(\d+)\n%%EOF/)?.[1]);
    expect(pdf.slice(startxref, startxref + 4)).toBe('xref');
  });

  it('creates sanitized current-view filenames with local dates and extensions', () => {
    expect(canvasExportFilename(' A/B:C*? ', 'svg', new Date(2026, 11, 17))).toBe(
      'A_B_C__-当前视野-2026-12-17.svg'
    );
    expect(canvasExportFilename('   ', 'pdf', new Date(2026, 0, 2))).toBe(
      '对话画布-当前视野-2026-01-02.pdf'
    );
    expect(canvasExportFilename('A\nB', 'svg', new Date(2026, 5, 3))).toBe(
      'AB-当前视野-2026-06-03.svg'
    );
  });

  it('returns an empty document for an invalid viewport', () => {
    const document = buildCanvasExportDocument(
      input({ viewport: { x: 0, y: 0, zoom: 0, width: 800, height: 400 } })
    );
    expect(document).toMatchObject({ width: 1, height: 1, nodes: [], edges: [] });
  });
});
