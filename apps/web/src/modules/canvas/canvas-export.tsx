import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import rehypeSanitize from 'rehype-sanitize';
import remarkGfm from 'remark-gfm';
import { Position, getSmoothStepPath } from '@xyflow/react';
import {
  NODE_STATUS_LABELS,
  sanitizeFilenamePart,
  type NodeView
} from '@branch-chat/shared';
import { formatNumber, truncateText } from '../../lib/format';
import type { CanvasVisualState } from './BranchNode';
import {
  planCanvasNodeContent,
  type CanvasConnectionSide,
  type CanvasNodeLayout,
  type GraphEdgeConnectionLayout,
  type GraphEdgeSpec,
  type GraphViewport
} from './graph-model';

const CANVAS_BACKGROUND = '#eef3f4';
const CANVAS_NODE_BORDER_RADIUS = 7;
const CANVAS_NODE_PADDING_X = 11;
const CANVAS_NODE_PADDING_TOP = 9;
const CANVAS_NODE_BODY_TOP = 31;
const CANVAS_NODE_BODY_BOTTOM_CHROME = 33;
const CANVAS_NODE_CONTENT_INSET = 12;
const CANVAS_NODE_CONTENT_GAP = 4;
const CANVAS_NODE_TITLE_FONT_SIZE = 13;
const CANVAS_NODE_TEXT_FONT_SIZE = 11;
const CANVAS_NODE_TITLE_LINE_HEIGHT = 18;
const CANVAS_NODE_TEXT_LINE_HEIGHT = 16;
const CANVAS_NODE_META_FONT_SIZE = 10;
const CANVAS_ANSWER_PREVIEW_LENGTH = 2000;
const CANVAS_EXPORT_EDGE_MARGIN = 24;
const CANVAS_EXPORT_ARROW_LENGTH = 8;
const CANVAS_EXPORT_ARROW_HALF_WIDTH = 4;
const CANVAS_EXPORT_DASH = [6, 4] as const;

const SIDE_POSITIONS: Record<CanvasConnectionSide, Position> = {
  top: Position.Top,
  right: Position.Right,
  bottom: Position.Bottom,
  left: Position.Left
};

const STATUS_COLORS: Record<NodeView['status'], string> = {
  completed: '#176c5d',
  generating: '#8a5a12',
  failed: '#a12c25',
  stopped: '#596a6f',
  interrupted: '#a44a0c'
};

const FALLBACK_CONNECTION: GraphEdgeConnectionLayout = {
  sourceSide: 'right',
  sourceRatio: 0.5,
  targetSide: 'left',
  targetRatio: 0.5
};

export type CanvasExportFormat = 'svg' | 'pdf';

export interface CanvasExportInput {
  nodes: NodeView[];
  layouts: ReadonlyMap<string, CanvasNodeLayout>;
  edges: GraphEdgeSpec[];
  connections: ReadonlyMap<string, GraphEdgeConnectionLayout>;
  selectedIds: string[];
  highlightedIds: ReadonlySet<string>;
  viewport: GraphViewport;
}

type ExportPathCommand =
  | { type: 'M'; x: number; y: number }
  | { type: 'L'; x: number; y: number }
  | { type: 'Q'; cx: number; cy: number; x: number; y: number }
  | { type: 'Z' };

type ExportDrawCommand =
  | {
      kind: 'rect';
      x: number;
      y: number;
      width: number;
      height: number;
      radius: number;
      fill?: string;
      stroke?: string;
      strokeWidth?: number;
    }
  | {
      kind: 'path';
      commands: ExportPathCommand[];
      fill?: string;
      stroke?: string;
      strokeWidth?: number;
    }
  | {
      kind: 'circle';
      cx: number;
      cy: number;
      radius: number;
      fill?: string;
      stroke?: string;
      strokeWidth?: number;
    }
  | {
      kind: 'text';
      x: number;
      y: number;
      text: string;
      fontSize: number;
      fill: string;
      fontWeight: 'normal' | 'bold';
      anchor: 'start' | 'middle' | 'end';
    };

export interface CanvasExportEdgeGraphic {
  path: ExportPathCommand[];
  arrow: ExportPathCommand[];
  stroke: string;
  strokeWidth: number;
  opacity: number;
  dash?: number[];
}

export interface CanvasExportNodeGraphic {
  clip: { x: number; y: number; width: number; height: number; radius: number };
  opacity: number;
  body: ExportDrawCommand[];
  border: { x: number; y: number; width: number; height: number; radius: number; stroke: string; strokeWidth: number };
}

export interface CanvasExportDocument {
  width: number;
  height: number;
  title: string;
  edges: CanvasExportEdgeGraphic[];
  nodes: CanvasExportNodeGraphic[];
}

function markdownPreview(text: string, maxLength: number): string {
  const trimmed = text.trim();
  const characters = Array.from(trimmed);
  if (characters.length <= maxLength) {
    return trimmed;
  }
  const slice = characters.slice(0, maxLength).join('');
  const lastBreak = slice.lastIndexOf('\n');
  const cutoff = lastBreak > maxLength / 2 ? lastBreak : slice.length;
  return `${slice.slice(0, cutoff).trimEnd()}…`;
}

function normalizeInlineText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function markdownLinesFromHtml(html: string): string[] {
  const lines: string[] = [];
  const pushLine = (value: string) => {
    const normalized = normalizeInlineText(value);
    if (normalized) {
      lines.push(normalized);
    }
  };
  const inlineText = (element: Element): string => {
    let text = '';
    for (const child of Array.from(element.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        text += child.textContent ?? '';
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) {
        continue;
      }
      const childElement = child as Element;
      const tag = childElement.tagName.toLowerCase();
      if (tag === 'ul' || tag === 'ol') {
        continue;
      }
      if (tag === 'img') {
        text += childElement.getAttribute('alt') ?? '';
        continue;
      }
      if (tag === 'br') {
        text += ' ';
        continue;
      }
      text += inlineText(childElement);
    }
    return text;
  };
  const visit = (node: Node) => {
    if (node.nodeType !== Node.ELEMENT_NODE) {
      return;
    }
    const element = node as Element;
    const tag = element.tagName.toLowerCase();
    if (tag === 'script' || tag === 'style') {
      return;
    }
    if (tag === 'pre') {
      for (const rawLine of (element.textContent ?? '').split(/\r?\n/)) {
        const line = rawLine.replace(/\s+$/, '');
        if (line.trim()) {
          lines.push(line);
        }
      }
      return;
    }
    if (tag === 'li') {
      const parent = element.parentElement;
      const ordered = parent?.tagName.toLowerCase() === 'ol';
      const index = ordered && parent ? Array.from(parent.children).indexOf(element) + 1 : null;
      pushLine(`${ordered ? `${index}.` : '-'} ${inlineText(element)}`);
      for (const child of Array.from(element.children)) {
        const childTag = child.tagName.toLowerCase();
        if (childTag === 'ul' || childTag === 'ol') {
          visit(child);
        }
      }
      return;
    }
    if (tag === 'tr') {
      const cells = Array.from(element.children)
        .map((cell) => normalizeInlineText(cell.textContent ?? ''))
        .filter(Boolean);
      if (cells.length > 0) {
        lines.push(cells.join(' | '));
      }
      return;
    }
    if (tag === 'p' || tag === 'blockquote' || /^h[1-6]$/.test(tag)) {
      pushLine(inlineText(element));
      return;
    }
    for (const child of Array.from(element.childNodes)) {
      visit(child);
    }
  };

  if (typeof DOMParser === 'undefined') {
    for (const rawLine of html.replace(/<[^>]*>/g, ' ').split(/\r?\n/)) {
      pushLine(rawLine);
    }
    return lines;
  }

  const parsed = new DOMParser().parseFromString(html, 'text/html');
  visit(parsed.body);
  return lines;
}

function renderedMarkdownLines(markdown: string): string[] {
  if (!markdown.trim()) {
    return [];
  }
  const html = renderToStaticMarkup(
    createElement(
      ReactMarkdown,
      {
        remarkPlugins: [remarkGfm],
        rehypePlugins: [rehypeSanitize],
        skipHtml: true
      },
      markdown
    )
  );
  return markdownLinesFromHtml(html);
}

function characterWidth(character: string, fontSize: number): number {
  const codePoint = character.codePointAt(0) ?? 0;
  if (character === ' ') {
    return fontSize * 0.32;
  }
  return codePoint >= 0x2e80 ? fontSize : fontSize * 0.62;
}

function measureTextWidth(text: string, fontSize: number): number {
  let width = 0;
  for (const character of Array.from(text)) {
    width += characterWidth(character, fontSize);
  }
  return width;
}

function wrapLine(text: string, maxWidth: number, fontSize: number): string[] {
  const normalized = normalizeInlineText(text);
  if (!normalized) {
    return [];
  }
  const lines: string[] = [];
  let current = '';
  let currentWidth = 0;
  for (const character of Array.from(normalized)) {
    const width = characterWidth(character, fontSize);
    if (current && currentWidth + width > maxWidth) {
      lines.push(current.trimEnd());
      current = '';
      currentWidth = 0;
    }
    if (!current && character === ' ') {
      continue;
    }
    current += character;
    currentWidth += width;
  }
  if (current) {
    lines.push(current.trimEnd());
  }
  return lines;
}

function truncateToWidth(text: string, maxWidth: number, fontSize: number): string {
  if (maxWidth <= 0 || !text) {
    return '';
  }
  if (measureTextWidth(text, fontSize) <= maxWidth) {
    return text;
  }
  const ellipsis = '…';
  let result = '';
  let width = measureTextWidth(ellipsis, fontSize);
  for (const character of Array.from(text)) {
    const characterWidthValue = characterWidth(character, fontSize);
    if (width + characterWidthValue > maxWidth) {
      break;
    }
    result += character;
    width += characterWidthValue;
  }
  return result ? `${result.trimEnd()}${ellipsis}` : ellipsis;
}

function wrapAndClamp(
  text: string,
  maxWidth: number,
  fontSize: number,
  maxLines: number
): string[] {
  if (maxLines <= 0) {
    return [];
  }
  const wrapped = wrapLine(text, maxWidth, fontSize);
  if (wrapped.length <= maxLines) {
    return wrapped;
  }
  const kept = wrapped.slice(0, maxLines);
  kept[kept.length - 1] = truncateToWidth(kept[kept.length - 1], maxWidth, fontSize);
  return kept;
}

function wrapRenderedLines(lines: string[], maxWidth: number, fontSize: number): string[] {
  return lines.flatMap((line) => wrapLine(line, maxWidth, fontSize));
}

function isValidViewport(viewport: GraphViewport): boolean {
  return (
    Number.isFinite(viewport.x) &&
    Number.isFinite(viewport.y) &&
    Number.isFinite(viewport.zoom) &&
    Number.isFinite(viewport.width) &&
    Number.isFinite(viewport.height) &&
    viewport.zoom > 0 &&
    viewport.width > 0 &&
    viewport.height > 0
  );
}

function rectsIntersect(
  left: { x: number; y: number; width: number; height: number },
  right: { x: number; y: number; width: number; height: number }
): boolean {
  return (
    left.x < right.x + right.width &&
    left.x + left.width > right.x &&
    left.y < right.y + right.height &&
    left.y + left.height > right.y
  );
}

function connectionPoint(
  layout: CanvasNodeLayout,
  side: CanvasConnectionSide,
  ratio: number
): { x: number; y: number } {
  if (side === 'top') {
    return { x: layout.x + layout.width * ratio, y: layout.y };
  }
  if (side === 'bottom') {
    return { x: layout.x + layout.width * ratio, y: layout.y + layout.height };
  }
  if (side === 'right') {
    return { x: layout.x + layout.width, y: layout.y + layout.height * ratio };
  }
  return { x: layout.x, y: layout.y + layout.height * ratio };
}

function parseSmoothStepPath(path: string): ExportPathCommand[] {
  const commands: ExportPathCommand[] = [];
  const commandPattern = /([MLQZ])([^MLQZ]*)/g;
  const numberPattern = /-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi;
  let match: RegExpExecArray | null;
  while ((match = commandPattern.exec(path)) !== null) {
    const type = match[1] as 'M' | 'L' | 'Q' | 'Z';
    if (type === 'Z') {
      commands.push({ type: 'Z' });
      continue;
    }
    const numbers = (match[2].match(numberPattern) ?? []).map(Number);
    if (type === 'Q') {
      if (numbers.length >= 4) {
        commands.push({
          type: 'Q',
          cx: numbers[0],
          cy: numbers[1],
          x: numbers[2],
          y: numbers[3]
        });
      }
      continue;
    }
    if (numbers.length >= 2) {
      commands.push({ type, x: numbers[0], y: numbers[1] });
    }
  }
  return commands;
}

function projectPath(
  commands: ExportPathCommand[],
  viewport: GraphViewport
): ExportPathCommand[] {
  const projectX = (x: number) => x * viewport.zoom + viewport.x;
  const projectY = (y: number) => y * viewport.zoom + viewport.y;
  return commands.map((command) => {
    if (command.type === 'Z') {
      return command;
    }
    if (command.type === 'Q') {
      return {
        ...command,
        cx: projectX(command.cx),
        cy: projectY(command.cy),
        x: projectX(command.x),
        y: projectY(command.y)
      };
    }
    return { ...command, x: projectX(command.x), y: projectY(command.y) };
  });
}

function pathBounds(commands: ExportPathCommand[]): {
  x: number;
  y: number;
  width: number;
  height: number;
} | null {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  const include = (x: number, y: number) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };
  for (const command of commands) {
    if (command.type === 'Z') {
      continue;
    }
    if (command.type === 'Q') {
      include(command.cx, command.cy);
    }
    include(command.x, command.y);
  }
  if (!Number.isFinite(minX)) {
    return null;
  }
  return {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY
  };
}

function arrowCommands(
  tip: { x: number; y: number },
  side: CanvasConnectionSide,
  zoom: number
): ExportPathCommand[] {
  const direction =
    side === 'left'
      ? { x: 1, y: 0 }
      : side === 'right'
        ? { x: -1, y: 0 }
        : side === 'top'
          ? { x: 0, y: 1 }
          : { x: 0, y: -1 };
  const length = CANVAS_EXPORT_ARROW_LENGTH * zoom;
  const halfWidth = CANVAS_EXPORT_ARROW_HALF_WIDTH * zoom;
  const baseX = tip.x - direction.x * length;
  const baseY = tip.y - direction.y * length;
  const perpendicularX = -direction.y;
  const perpendicularY = direction.x;
  return [
    { type: 'M', x: tip.x, y: tip.y },
    {
      type: 'L',
      x: baseX + perpendicularX * halfWidth,
      y: baseY + perpendicularY * halfWidth
    },
    {
      type: 'L',
      x: baseX - perpendicularX * halfWidth,
      y: baseY - perpendicularY * halfWidth
    },
    { type: 'Z' }
  ];
}

function visualStateForNode(
  nodeId: string,
  selectedIds: string[],
  highlightedIds: ReadonlySet<string>
): CanvasVisualState {
  if (selectedIds.includes(nodeId)) {
    return 'selected';
  }
  if (highlightedIds.has(nodeId)) {
    return 'ancestor';
  }
  return selectedIds.length > 0 ? 'dimmed' : 'normal';
}

function nodeFill(node: NodeView, visualState: CanvasVisualState): string {
  if (visualState === 'selected') {
    return node.kind === 'merge' ? '#fffaf0' : '#f8fcfb';
  }
  if (node.kind === 'merge') {
    return '#fffbf3';
  }
  return visualState === 'ancestor' ? '#f7fbfa' : '#ffffff';
}

function nodeBorder(visualState: CanvasVisualState): string {
  if (visualState === 'selected') {
    return '#0f766e';
  }
  return visualState === 'ancestor' ? '#72b8ae' : '#c8d6d9';
}

function buildNodeGraphic(
  node: NodeView,
  layout: CanvasNodeLayout,
  visualState: CanvasVisualState,
  selectionIndex: number | null,
  viewport: GraphViewport
): CanvasExportNodeGraphic {
  const zoom = viewport.zoom;
  const rect = {
    x: layout.x * zoom + viewport.x,
    y: layout.y * zoom + viewport.y,
    width: layout.width * zoom,
    height: layout.height * zoom
  };
  const radius = CANVAS_NODE_BORDER_RADIUS * zoom;
  const contentX = rect.x + CANVAS_NODE_CONTENT_INSET * zoom;
  const contentWidth = Math.max(1, (layout.width - CANVAS_NODE_CONTENT_INSET * 2) * zoom);
  const titleFontSize = CANVAS_NODE_TITLE_FONT_SIZE * zoom;
  const textFontSize = CANVAS_NODE_TEXT_FONT_SIZE * zoom;
  const metaFontSize = CANVAS_NODE_META_FONT_SIZE * zoom;
  const titleLineHeight = CANVAS_NODE_TITLE_LINE_HEIGHT * zoom;
  const textLineHeight = CANVAS_NODE_TEXT_LINE_HEIGHT * zoom;
  const contentGap = CANVAS_NODE_CONTENT_GAP * zoom;
  const questionPreview = truncateText(node.question, 600);
  const answerPreview = node.answer ? markdownPreview(node.answer, CANVAS_ANSWER_PREVIEW_LENGTH) : '';
  const contentPlan = planCanvasNodeContent(layout.width, layout.height, {
    title: node.title,
    question: questionPreview,
    answer: answerPreview
  });
  const showQuestion = questionPreview.length > 0 && contentPlan.questionLines > 0;
  const showAnswer = answerPreview.length > 0 && contentPlan.answerLines > 0;
  const body: ExportDrawCommand[] = [
    {
      kind: 'rect',
      ...rect,
      radius: 0,
      fill: nodeFill(node, visualState)
    }
  ];
  const isMerge = node.kind === 'merge';
  if (isMerge) {
    body.push({
      kind: 'rect',
      x: rect.x,
      y: rect.y,
      width: 4 * zoom,
      height: rect.height,
      radius: 0,
      fill: '#c38827'
    });
  }

  const headerBaseline = rect.y + (CANVAS_NODE_PADDING_TOP + 12) * zoom;
  body.push({
    kind: 'text',
    x: rect.x + CANVAS_NODE_PADDING_X * zoom,
    y: headerBaseline,
    text: isMerge ? '合并节点' : '对话节点',
    fontSize: metaFontSize,
    fill: isMerge ? '#8a4b09' : '#5f7378',
    fontWeight: 'bold',
    anchor: 'start'
  });
  const statusLabel = NODE_STATUS_LABELS[node.status];
  const statusColor = STATUS_COLORS[node.status];
  const statusRight = rect.x + rect.width - CANVAS_NODE_PADDING_X * zoom;
  const statusWidth = measureTextWidth(statusLabel, metaFontSize);
  body.push({
    kind: 'circle',
    cx: statusRight - statusWidth - 8 * zoom,
    cy: rect.y + (CANVAS_NODE_PADDING_TOP + 8.5) * zoom,
    radius: 2.5 * zoom,
    fill: statusColor
  });
  body.push({
    kind: 'text',
    x: statusRight,
    y: headerBaseline,
    text: statusLabel,
    fontSize: metaFontSize,
    fill: statusColor,
    fontWeight: 'bold',
    anchor: 'end'
  });

  let cursorY = rect.y + CANVAS_NODE_BODY_TOP * zoom;
  const titleLines = wrapAndClamp(
    node.title,
    contentWidth,
    titleFontSize,
    contentPlan.titleLines
  );
  for (const line of titleLines) {
    body.push({
      kind: 'text',
      x: contentX,
      y: cursorY + titleFontSize * 0.82,
      text: line,
      fontSize: titleFontSize,
      fill: '#172126',
      fontWeight: 'bold',
      anchor: 'start'
    });
    cursorY += titleLineHeight;
  }

  let questionLines: string[] = [];
  if (showQuestion) {
    if (titleLines.length > 0) {
      cursorY += contentGap;
    }
    questionLines = wrapAndClamp(
      questionPreview,
      contentWidth,
      textFontSize,
      contentPlan.questionLines
    );
    for (const line of questionLines) {
      body.push({
        kind: 'text',
        x: contentX,
        y: cursorY + textFontSize * 0.82,
        text: line,
        fontSize: textFontSize,
        fill: '#607277',
        fontWeight: 'normal',
        anchor: 'start'
      });
      cursorY += textLineHeight;
    }
  }

  if (showAnswer) {
    if (titleLines.length > 0 || questionLines.length > 0) {
      cursorY += contentGap;
    }
    const bodyBottom = rect.y + (layout.height - CANVAS_NODE_BODY_BOTTOM_CHROME) * zoom;
    const maxAnswerLines = Math.max(0, Math.floor((bodyBottom - cursorY) / textLineHeight));
    const answerLines = wrapRenderedLines(
      renderedMarkdownLines(answerPreview),
      contentWidth,
      textFontSize
    ).slice(0, maxAnswerLines);
    for (const line of answerLines) {
      body.push({
        kind: 'text',
        x: contentX,
        y: cursorY + textFontSize * 0.82,
        text: line,
        fontSize: textFontSize,
        fill: '#4d6267',
        fontWeight: 'normal',
        anchor: 'start'
      });
      cursorY += textLineHeight;
    }
  }

  const footBaseline = rect.y + (layout.height - 15) * zoom;
  let footRight = rect.x + rect.width - CANVAS_NODE_CONTENT_INSET * zoom;
  if (selectionIndex !== null) {
    const circleRadius = 9.5 * zoom;
    const circleCenterX = footRight - circleRadius;
    const circleCenterY = rect.y + (layout.height - 18.5) * zoom;
    body.push({
      kind: 'circle',
      cx: circleCenterX,
      cy: circleCenterY,
      radius: circleRadius,
      fill: '#c38827'
    });
    body.push({
      kind: 'text',
      x: circleCenterX,
      y: circleCenterY + 3.5 * zoom,
      text: String(selectionIndex),
      fontSize: metaFontSize,
      fill: '#ffffff',
      fontWeight: 'bold',
      anchor: 'middle'
    });
    footRight -= circleRadius * 2 + 8 * zoom;
  }

  const tokenTotal = (node.promptTokens ?? 0) + (node.completionTokens ?? 0);
  const showTokens = node.promptTokens !== null || node.completionTokens !== null;
  if (showTokens) {
    const tokenText = `${formatNumber(tokenTotal)} tokens`;
    const tokenWidth = measureTextWidth(tokenText, metaFontSize);
    body.push({
      kind: 'text',
      x: footRight,
      y: footBaseline,
      text: tokenText,
      fontSize: metaFontSize,
      fill: '#627479',
      fontWeight: 'normal',
      anchor: 'end'
    });
    footRight -= tokenWidth + 8 * zoom;
  }

  const modelWidth = Math.max(0, footRight - contentX);
  const modelName = truncateToWidth(node.modelSnapshot.name, modelWidth, metaFontSize);
  if (modelName) {
    body.push({
      kind: 'text',
      x: contentX,
      y: footBaseline,
      text: modelName,
      fontSize: metaFontSize,
      fill: '#627479',
      fontWeight: 'normal',
      anchor: 'start'
    });
  }

  return {
    clip: { ...rect, radius },
    opacity: visualState === 'dimmed' ? 0.34 : 1,
    body,
    border: {
      ...rect,
      radius,
      stroke: nodeBorder(visualState),
      strokeWidth: (visualState === 'selected' ? 1.5 : 1) * zoom
    }
  };
}

export function buildCanvasExportDocument(
  input: CanvasExportInput,
  title = '对话画布'
): CanvasExportDocument {
  if (!isValidViewport(input.viewport)) {
    return { width: 1, height: 1, title, edges: [], nodes: [] };
  }
  const { viewport } = input;
  const width = Math.max(1, viewport.width);
  const height = Math.max(1, viewport.height);
  const viewBounds = {
    x: -viewport.x / viewport.zoom,
    y: -viewport.y / viewport.zoom,
    width: viewport.width / viewport.zoom,
    height: viewport.height / viewport.zoom
  };
  const visibleNodeIds = new Set<string>();
  for (const node of input.nodes) {
    const layout = input.layouts.get(node.id);
    if (layout && rectsIntersect(layout, viewBounds)) {
      visibleNodeIds.add(node.id);
    }
  }

  const nodeGraphics = input.nodes
    .filter((node) => visibleNodeIds.has(node.id))
    .map((node) => {
      const layout = input.layouts.get(node.id);
      if (!layout) {
        return null;
      }
      const visualState = visualStateForNode(node.id, input.selectedIds, input.highlightedIds);
      const selectionIndex =
        input.selectedIds.length > 1 && visualState === 'selected'
          ? input.selectedIds.indexOf(node.id) + 1
          : null;
      return buildNodeGraphic(node, layout, visualState, selectionIndex, viewport);
    })
    .filter((graphic): graphic is CanvasExportNodeGraphic => graphic !== null);

  const nodeMap = new Map(input.nodes.map((node) => [node.id, node]));
  const edgeGraphics: CanvasExportEdgeGraphic[] = [];
  const viewportBounds = { x: 0, y: 0, width, height };
  const edgeClipMargin = CANVAS_EXPORT_EDGE_MARGIN * viewport.zoom;
  for (const edge of input.edges) {
    const sourceLayout = input.layouts.get(edge.source);
    const targetLayout = input.layouts.get(edge.target);
    if (!sourceLayout || !targetLayout) {
      continue;
    }
    const connection = input.connections.get(edge.id) ?? FALLBACK_CONNECTION;
    const sourcePoint = connectionPoint(
      sourceLayout,
      connection.sourceSide,
      connection.sourceRatio
    );
    const targetPoint = connectionPoint(
      targetLayout,
      connection.targetSide,
      connection.targetRatio
    );
    const [flowPath] = getSmoothStepPath({
      sourceX: sourcePoint.x,
      sourceY: sourcePoint.y,
      sourcePosition: SIDE_POSITIONS[connection.sourceSide],
      targetX: targetPoint.x,
      targetY: targetPoint.y,
      targetPosition: SIDE_POSITIONS[connection.targetSide]
    });
    const projectedPath = projectPath(parseSmoothStepPath(flowPath), viewport);
    const bounds = pathBounds(projectedPath);
    if (
      !bounds ||
      !rectsIntersect(
        {
          x: bounds.x - edgeClipMargin,
          y: bounds.y - edgeClipMargin,
          width: bounds.width + edgeClipMargin * 2,
          height: bounds.height + edgeClipMargin * 2
        },
        viewportBounds
      )
    ) {
      continue;
    }
    const active =
      input.selectedIds.length > 0 &&
      input.highlightedIds.has(edge.source) &&
      input.highlightedIds.has(edge.target);
    const dimmed = input.selectedIds.length > 0 && !active;
    const projectedTarget = {
      x: targetPoint.x * viewport.zoom + viewport.x,
      y: targetPoint.y * viewport.zoom + viewport.y
    };
    edgeGraphics.push({
      path: projectedPath,
      arrow: arrowCommands(projectedTarget, connection.targetSide, viewport.zoom),
      stroke: active ? '#0f766e' : '#8ca0a5',
      strokeWidth: (active ? 2.2 : 1.4) * viewport.zoom,
      opacity: dimmed ? 0.3 : 1,
      dash:
        nodeMap.get(edge.target)?.status === 'generating'
          ? CANVAS_EXPORT_DASH.map((value) => value * viewport.zoom)
          : undefined
    });
  }

  return {
    width,
    height,
    title,
    edges: edgeGraphics,
    nodes: nodeGraphics
  };
}

export function canvasExportFilename(
  title: string,
  format: CanvasExportFormat,
  now = new Date()
): string {
  const safeTitle = sanitizeFilenamePart(title.trim() || '对话画布');
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
  return `${safeTitle}-当前视野-${date}.${format}`;
}

function formatNumberValue(value: number): string {
  if (!Number.isFinite(value) || Math.abs(value) < 0.0005) {
    return '0';
  }
  return String(Math.round(value * 1000) / 1000);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function svgPathData(commands: ExportPathCommand[]): string {
  return commands
    .map((command) => {
      if (command.type === 'Z') {
        return 'Z';
      }
      if (command.type === 'Q') {
        return `Q${formatNumberValue(command.cx)} ${formatNumberValue(command.cy)} ${formatNumberValue(
          command.x
        )} ${formatNumberValue(command.y)}`;
      }
      return `${command.type}${formatNumberValue(command.x)} ${formatNumberValue(command.y)}`;
    })
    .join(' ');
}

function svgPaintAttributes(
  fill?: string,
  stroke?: string,
  strokeWidth?: number
): string {
  const attributes: string[] = [];
  attributes.push(`fill="${fill ?? 'none'}"`);
  if (stroke) {
    attributes.push(`stroke="${stroke}"`);
    if (strokeWidth !== undefined) {
      attributes.push(`stroke-width="${formatNumberValue(strokeWidth)}"`);
    }
  }
  return attributes.join(' ');
}

function renderDrawCommandSvg(command: ExportDrawCommand): string {
  if (command.kind === 'rect') {
    const radius = command.radius > 0 ? ` rx="${formatNumberValue(command.radius)}"` : '';
    return `<rect x="${formatNumberValue(command.x)}" y="${formatNumberValue(
      command.y
    )}" width="${formatNumberValue(command.width)}" height="${formatNumberValue(
      command.height
    )}"${radius} ${svgPaintAttributes(command.fill, command.stroke, command.strokeWidth)}/>`;
  }
  if (command.kind === 'path') {
    return `<path d="${svgPathData(command.commands)}" ${svgPaintAttributes(
      command.fill,
      command.stroke,
      command.strokeWidth
    )}/>`;
  }
  if (command.kind === 'circle') {
    return `<circle cx="${formatNumberValue(command.cx)}" cy="${formatNumberValue(
      command.cy
    )}" r="${formatNumberValue(command.radius)}" ${svgPaintAttributes(
      command.fill,
      command.stroke,
      command.strokeWidth
    )}/>`;
  }
  const anchor = command.anchor === 'start' ? '' : ` text-anchor="${command.anchor}"`;
  return `<text x="${formatNumberValue(command.x)}" y="${formatNumberValue(
    command.y
  )}" font-size="${formatNumberValue(command.fontSize)}" fill="${command.fill}" font-weight="${
    command.fontWeight === 'bold' ? '700' : '400'
  }"${anchor}>${escapeXml(command.text)}</text>`;
}

export function renderCanvasExportSvg(document: CanvasExportDocument): string {
  const clipPaths = document.nodes
    .map(
      (node, index) =>
        `<clipPath id="canvas-node-clip-${index}"><rect x="${formatNumberValue(
          node.clip.x
        )}" y="${formatNumberValue(node.clip.y)}" width="${formatNumberValue(
          node.clip.width
        )}" height="${formatNumberValue(node.clip.height)}" rx="${formatNumberValue(
          node.clip.radius
        )}"/></clipPath>`
    )
    .join('');
  const edges = document.edges
    .map((edge) => {
      const opacity = edge.opacity < 0.999 ? ` opacity="${formatNumberValue(edge.opacity)}"` : '';
      const dash = edge.dash
        ? ` stroke-dasharray="${edge.dash.map(formatNumberValue).join(' ')}"`
        : '';
      return `<g${opacity}><path d="${svgPathData(edge.path)}" fill="none" stroke="${
        edge.stroke
      }" stroke-width="${formatNumberValue(edge.strokeWidth)}"${dash}/><path d="${svgPathData(
        edge.arrow
      )}" fill="${edge.stroke}"/></g>`;
    })
    .join('');
  const nodes = document.nodes
    .map((node, index) => {
      const opacity = node.opacity < 0.999 ? ` opacity="${formatNumberValue(node.opacity)}"` : '';
      const body = node.body.map(renderDrawCommandSvg).join('');
      return `<g${opacity}><g clip-path="url(#canvas-node-clip-${index})">${body}</g><rect x="${formatNumberValue(
        node.border.x
      )}" y="${formatNumberValue(node.border.y)}" width="${formatNumberValue(
        node.border.width
      )}" height="${formatNumberValue(node.border.height)}" rx="${formatNumberValue(
        node.border.radius
      )}" fill="none" stroke="${node.border.stroke}" stroke-width="${formatNumberValue(
        node.border.strokeWidth
      )}"/></g>`;
    })
    .join('');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" width="${formatNumberValue(
      document.width
    )}" height="${formatNumberValue(document.height)}" viewBox="0 0 ${formatNumberValue(
      document.width
    )} ${formatNumberValue(document.height)}" role="img" aria-label="${escapeXml(
      document.title
    )}" font-family="Arial, 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif">`,
    `<title>${escapeXml(document.title)}</title>`,
    `<defs><clipPath id="canvas-viewport-clip"><rect x="0" y="0" width="${formatNumberValue(
      document.width
    )}" height="${formatNumberValue(document.height)}"/></clipPath>${clipPaths}</defs>`,
    '<g clip-path="url(#canvas-viewport-clip)">',
    `<rect width="100%" height="100%" fill="${CANVAS_BACKGROUND}"/>`,
    `<g stroke-linecap="round" stroke-linejoin="round">${edges}</g>`,
    nodes,
    '</g>',
    '</svg>'
  ].join('\n');
}

function normalizeOpacity(opacity: number): number {
  return Math.round(Math.min(1, Math.max(0, opacity)) * 1000) / 1000;
}

function opacityResourceName(opacity: number): string {
  return `GS${Math.round(normalizeOpacity(opacity) * 1000)}`;
}

function rgbChannels(color: string): [number, number, number] {
  const normalized = color.replace('#', '');
  const expanded =
    normalized.length === 3
      ? normalized
          .split('')
          .map((character) => `${character}${character}`)
          .join('')
      : normalized;
  return [
    parseInt(expanded.slice(0, 2), 16) / 255,
    parseInt(expanded.slice(2, 4), 16) / 255,
    parseInt(expanded.slice(4, 6), 16) / 255
  ];
}

function pdfFillColor(color: string): string {
  const [red, green, blue] = rgbChannels(color);
  return `${formatNumberValue(red)} ${formatNumberValue(green)} ${formatNumberValue(blue)} rg`;
}

function pdfStrokeColor(color: string): string {
  const [red, green, blue] = rgbChannels(color);
  return `${formatNumberValue(red)} ${formatNumberValue(green)} ${formatNumberValue(blue)} RG`;
}

function pdfPoint(x: number, y: number, pageHeight: number): string {
  return `${formatNumberValue(x)} ${formatNumberValue(pageHeight - y)}`;
}

function pdfPathCommands(commands: ExportPathCommand[], pageHeight: number): string {
  const operators: string[] = [];
  let currentX = 0;
  let currentY = 0;
  for (const command of commands) {
    if (command.type === 'M') {
      operators.push(`${pdfPoint(command.x, command.y, pageHeight)} m`);
      currentX = command.x;
      currentY = command.y;
      continue;
    }
    if (command.type === 'L') {
      operators.push(`${pdfPoint(command.x, command.y, pageHeight)} l`);
      currentX = command.x;
      currentY = command.y;
      continue;
    }
    if (command.type === 'Q') {
      const controlX = currentX + (2 / 3) * (command.cx - currentX);
      const controlY = currentY + (2 / 3) * (command.cy - currentY);
      const endControlX = command.x + (2 / 3) * (command.cx - command.x);
      const endControlY = command.y + (2 / 3) * (command.cy - command.y);
      operators.push(
        `${pdfPoint(controlX, controlY, pageHeight)} ${pdfPoint(
          endControlX,
          endControlY,
          pageHeight
        )} ${pdfPoint(command.x, command.y, pageHeight)} c`
      );
      currentX = command.x;
      currentY = command.y;
      continue;
    }
    operators.push('h');
  }
  return operators.join(' ');
}

function pdfRoundedRectPath(
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
  pageHeight: number
): string {
  const corner = Math.min(Math.max(0, radius), width / 2, height / 2);
  if (corner <= 0.01) {
    return `${formatNumberValue(x)} ${formatNumberValue(pageHeight - y - height)} ${formatNumberValue(
      width
    )} ${formatNumberValue(height)} re`;
  }
  const handle = corner * 0.5522847498;
  const point = (px: number, py: number) => pdfPoint(px, py, pageHeight);
  return [
    `${point(x + corner, y)} m`,
    `${point(x + width - corner, y)} l`,
    `${point(x + width - corner + handle, y)} ${point(x + width, y + corner - handle)} ${point(
      x + width,
      y + corner
    )} c`,
    `${point(x + width, y + height - corner)} l`,
    `${point(x + width, y + height - corner + handle)} ${point(
      x + width - corner + handle,
      y + height
    )} ${point(x + width - corner, y + height)} c`,
    `${point(x + corner, y + height)} l`,
    `${point(x + corner - handle, y + height)} ${point(x, y + height - corner + handle)} ${point(
      x,
      y + height - corner
    )} c`,
    `${point(x, y + corner)} l`,
    `${point(x, y + corner - handle)} ${point(x + corner - handle, y)} ${point(x + corner, y)} c`,
    'h'
  ].join(' ');
}

function pdfCirclePath(
  cx: number,
  cy: number,
  radius: number,
  pageHeight: number
): string {
  const handle = radius * 0.5522847498;
  const point = (x: number, y: number) => pdfPoint(x, y, pageHeight);
  return [
    `${point(cx + radius, cy)} m`,
    `${point(cx + radius, cy + handle)} ${point(cx + handle, cy + radius)} ${point(
      cx,
      cy + radius
    )} c`,
    `${point(cx - handle, cy + radius)} ${point(cx - radius, cy + handle)} ${point(
      cx - radius,
      cy
    )} c`,
    `${point(cx - radius, cy - handle)} ${point(cx - handle, cy - radius)} ${point(
      cx,
      cy - radius
    )} c`,
    `${point(cx + handle, cy - radius)} ${point(cx + radius, cy - handle)} ${point(
      cx + radius,
      cy
    )} c`,
    'h'
  ].join(' ');
}

function sanitizePdfText(text: string): string {
  let sanitized = '';
  for (const character of text) {
    const codePoint = character.codePointAt(0) ?? 0;
    sanitized += codePoint < 0x20 || codePoint === 0x7f ? ' ' : character;
  }
  return sanitized;
}

function hasNonAscii(text: string): boolean {
  for (const character of Array.from(text)) {
    if ((character.codePointAt(0) ?? 0) > 0x7e) {
      return true;
    }
  }
  return false;
}

function latinHex(text: string): string {
  return Array.from(text)
    .map((character) => ((character.codePointAt(0) ?? 0x3f) & 0xff).toString(16).padStart(2, '0'))
    .join('');
}

function unicodeHex(text: string): string {
  return Array.from(text)
    .map((character) => {
      const codePoint = character.codePointAt(0) ?? 0x3f;
      return (codePoint <= 0xffff ? codePoint : 0x3f).toString(16).padStart(4, '0');
    })
    .join('');
}

function renderTextPdf(command: Extract<ExportDrawCommand, { kind: 'text' }>, pageHeight: number): string {
  const text = sanitizePdfText(command.text);
  if (!text) {
    return '';
  }
  const nonAscii = hasNonAscii(text);
  const font = nonAscii ? 'F2' : command.fontWeight === 'bold' ? 'F1B' : 'F1';
  const encoded = nonAscii ? unicodeHex(text) : latinHex(text);
  const width = measureTextWidth(text, command.fontSize);
  const x =
    command.anchor === 'middle'
      ? command.x - width / 2
      : command.anchor === 'end'
        ? command.x - width
        : command.x;
  const y = pageHeight - command.y;
  return `${pdfFillColor(command.fill)} BT /${font} ${formatNumberValue(
    command.fontSize
  )} Tf 1 0 0 1 ${formatNumberValue(x)} ${formatNumberValue(y)} Tm <${encoded}> Tj ET`;
}

function renderDrawCommandPdf(command: ExportDrawCommand, pageHeight: number): string {
  if (command.kind === 'rect') {
    const path = pdfRoundedRectPath(
      command.x,
      command.y,
      command.width,
      command.height,
      command.radius,
      pageHeight
    );
    const parts: string[] = [];
    if (command.fill) {
      parts.push(pdfFillColor(command.fill));
    }
    if (command.stroke) {
      parts.push(pdfStrokeColor(command.stroke));
      if (command.strokeWidth !== undefined) {
        parts.push(`${formatNumberValue(command.strokeWidth)} w`);
      }
    }
    parts.push(`${path} ${command.fill && command.stroke ? 'B' : command.fill ? 'f' : 'S'}`);
    return parts.join('\n');
  }
  if (command.kind === 'path') {
    const parts: string[] = [];
    if (command.fill) {
      parts.push(pdfFillColor(command.fill));
    }
    if (command.stroke) {
      parts.push(pdfStrokeColor(command.stroke));
      if (command.strokeWidth !== undefined) {
        parts.push(`${formatNumberValue(command.strokeWidth)} w 1 J 1 j`);
      }
    }
    parts.push(`${pdfPathCommands(command.commands, pageHeight)} ${
      command.fill && command.stroke ? 'B' : command.fill ? 'f' : 'S'
    }`);
    return parts.join('\n');
  }
  if (command.kind === 'circle') {
    const parts: string[] = [];
    if (command.fill) {
      parts.push(pdfFillColor(command.fill));
    }
    if (command.stroke) {
      parts.push(pdfStrokeColor(command.stroke));
      if (command.strokeWidth !== undefined) {
        parts.push(`${formatNumberValue(command.strokeWidth)} w`);
      }
    }
    parts.push(`${pdfCirclePath(command.cx, command.cy, command.radius, pageHeight)} ${
      command.fill && command.stroke ? 'B' : command.fill ? 'f' : 'S'
    }`);
    return parts.join('\n');
  }
  return renderTextPdf(command, pageHeight);
}

function renderEdgePdf(
  edge: CanvasExportEdgeGraphic,
  pageHeight: number,
  gsNames: ReadonlyMap<number, string>
): string {
  const parts: string[] = ['q'];
  const opacity = normalizeOpacity(edge.opacity);
  const opacityName = opacity < 1 ? gsNames.get(opacity) : undefined;
  if (opacityName) {
    parts.push(`/${opacityName} gs`);
  }
  parts.push(pdfStrokeColor(edge.stroke));
  parts.push(`${formatNumberValue(edge.strokeWidth)} w 1 J 1 j`);
  if (edge.dash) {
    parts.push(`[${edge.dash.map(formatNumberValue).join(' ')}] 0 d`);
  } else {
    parts.push('[] 0 d');
  }
  parts.push(`${pdfPathCommands(edge.path, pageHeight)} S`);
  parts.push(pdfFillColor(edge.stroke));
  parts.push(`${pdfPathCommands(edge.arrow, pageHeight)} f`);
  parts.push('Q');
  return parts.join('\n');
}

function renderNodePdf(
  node: CanvasExportNodeGraphic,
  pageHeight: number,
  gsNames: ReadonlyMap<number, string>
): string {
  const parts: string[] = ['q'];
  const opacity = normalizeOpacity(node.opacity);
  const opacityName = opacity < 1 ? gsNames.get(opacity) : undefined;
  if (opacityName) {
    parts.push(`/${opacityName} gs`);
  }
  parts.push('q');
  parts.push(
    `${pdfRoundedRectPath(
      node.clip.x,
      node.clip.y,
      node.clip.width,
      node.clip.height,
      node.clip.radius,
      pageHeight
    )} W n`
  );
  for (const command of node.body) {
    const rendered = renderDrawCommandPdf(command, pageHeight);
    if (rendered) {
      parts.push(rendered);
    }
  }
  parts.push('Q');
  parts.push('[] 0 d');
  parts.push(pdfStrokeColor(node.border.stroke));
  parts.push(`${formatNumberValue(node.border.strokeWidth)} w`);
  parts.push(
    `${pdfRoundedRectPath(
      node.border.x,
      node.border.y,
      node.border.width,
      node.border.height,
      node.border.radius,
      pageHeight
    )} S`
  );
  parts.push('Q');
  return parts.join('\n');
}

export function renderCanvasExportPdf(document: CanvasExportDocument): string {
  const opacityValues = Array.from(
    new Set(
      [...document.edges.map((edge) => normalizeOpacity(edge.opacity)), ...document.nodes.map((node) => normalizeOpacity(node.opacity))].filter(
        (opacity) => opacity < 1
      )
    )
  ).sort((left, right) => left - right);
  const gsNames = new Map<number, string>();
  opacityValues.forEach((opacity) => gsNames.set(opacity, opacityResourceName(opacity)));
  const gsObjectNumbers = new Map<number, number>();
  opacityValues.forEach((opacity, index) => gsObjectNumbers.set(opacity, 9 + index));
  const contentObjectNumber = 9 + opacityValues.length;

  const contentParts: string[] = ['q', `0 0 ${formatNumberValue(document.width)} ${formatNumberValue(
    document.height
  )} re W n`, `${pdfFillColor(CANVAS_BACKGROUND)} 0 0 ${formatNumberValue(
    document.width
  )} ${formatNumberValue(document.height)} re f`];
  for (const edge of document.edges) {
    contentParts.push(renderEdgePdf(edge, document.height, gsNames));
  }
  for (const node of document.nodes) {
    contentParts.push(renderNodePdf(node, document.height, gsNames));
  }
  contentParts.push('Q');
  const content = contentParts.join('\n');

  const extGStateResource =
    opacityValues.length > 0
      ? `/ExtGState << ${opacityValues
          .map((opacity) => `/${gsNames.get(opacity)} ${gsObjectNumbers.get(opacity)} 0 R`)
          .join(' ')} >>`
      : '';
  const pageObject = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${formatNumberValue(
    document.width
  )} ${formatNumberValue(document.height)}] /Resources << /ProcSet [/PDF /Text] /Font << /F1 4 0 R /F1B 5 0 R /F2 6 0 R >> ${extGStateResource} >> /Contents ${contentObjectNumber} 0 R >>`;

  const objects: string[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    pageObject,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [7 0 R] >>',
    '<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> /FontDescriptor 8 0 R /DW 1000 >>',
    '<< /Type /FontDescriptor /FontName /STSong-Light /Flags 6 /FontBBox [-25 -254 1000 880] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 700 /StemV 80 >>'
  ];
  for (const opacity of opacityValues) {
    const normalized = formatNumberValue(opacity);
    objects.push(`<< /Type /ExtGState /ca ${normalized} /CA ${normalized} >>`);
  }
  objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  objects.forEach((object, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let index = 1; index <= objects.length; index += 1) {
    pdf += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return pdf;
}
