import {
  computeBudget,
  estimateMessagesTokens,
  estimateTokens,
  MODEL_SOURCE_LABELS,
  sanitizeFilenamePart,
  summarySchema,
  type BudgetStatus,
  type ContextEntry,
  type ExportResult,
  type ModelSnapshot,
  type NodeKind,
  type NodeStatus,
  type SummaryResult
} from '@branch-chat/shared';
import type { z } from 'zod';
import type { Clock } from '../infra/clock.js';
import { systemClock } from '../infra/clock.js';
import { AppError } from '../infra/errors.js';
import type { ModelClient } from '../model-catalog/client.js';
import type { ModelCatalogService, ResolvedModel } from '../model-catalog/service.js';
import type { AppDatabase } from '../persistence/db.js';
import type { ContextService, GraphNode } from '../context/service.js';

export type SummaryInput = z.infer<typeof summarySchema>;

export const SUMMARY_SYSTEM_PROMPT = `你正在为 Branch Chat 生成导出辅助总结。请严格只使用用户提供的对话材料，不得补充外部知识。输出使用简体中文，并固定包含以下五个二级标题，顺序不变：
## 主题
## 已确认的结论
## 关键机制与心智模型
## 未解决的问题
## 下一步该问什么
要求：
- “已确认的结论”和“关键机制与心智模型”中的每条结论都必须带材料中的节点编号，例如 [1]、[2]。
- 编号必须与材料中的 [n] 完全一致，不得重编号。
- 无法从材料确认的内容标记为“待验证”，不要猜测。
- 不要输出材料之外的信息，不要输出时间、文件名、模型名或其他文件元数据。`;

const SUMMARY_SECTION_TITLES = [
  '主题',
  '已确认的结论',
  '关键机制与心智模型',
  '未解决的问题',
  '下一步该问什么'
] as const;

export interface SummaryPreview {
  nodeId: string;
  scope: SummaryInput['scope'];
  nodeCount: number;
  model: ModelSnapshot;
  estimatedInputTokens: number;
  availableInputTokens: number;
  budgetRatio: number;
  budgetStatus: BudgetStatus;
  budgetMessage: string;
  maxCostEstimate: number | null;
}

interface NodeUsageRow {
  prompt_tokens: number | null;
  completion_tokens: number | null;
  tokens_estimated: number;
}

function modelLabel(model: ModelSnapshot): string {
  return `${model.name}（${MODEL_SOURCE_LABELS[model.source]}，${model.providerModel}）`;
}

function usageLabel(node: {
  promptTokens: number | null;
  completionTokens: number | null;
  tokensEstimated: boolean;
}): string {
  if (node.promptTokens === null && node.completionTokens === null) {
    return '暂无 token 用量记录';
  }
  const label = node.tokensEstimated ? '估算' : '服务返回实际值';
  return `输入 ${node.promptTokens ?? '未知'} / 输出 ${node.completionTokens ?? '未知'}（${label}）`;
}

function nodeStatusLabel(status: NodeStatus): string {
  const labels: Record<NodeStatus, string> = {
    generating: '生成中',
    completed: '已完成',
    stopped: '已停止',
    failed: '生成失败',
    interrupted: '已中断'
  };
  return labels[status];
}

function nodeKindLabel(kind: NodeKind): string {
  return kind === 'merge' ? '合并节点' : '普通节点';
}

function computeUsageCost(
  model: Pick<ModelSnapshot, 'inputPricePer1M' | 'outputPricePer1M'>,
  promptTokens: number | null,
  completionTokens: number | null
): number | null {
  if (
    promptTokens === null ||
    completionTokens === null ||
    model.inputPricePer1M === null ||
    model.outputPricePer1M === null
  ) {
    return null;
  }
  return (promptTokens / 1_000_000) * model.inputPricePer1M +
    (completionTokens / 1_000_000) * model.outputPricePer1M;
}

function normalizeSummaryMarkdown(raw: string, nodeCount: number): string {
  const normalized = raw.replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    throw new AppError(400, 'MODEL_REQUEST_FAILED', '模型未返回总结内容，请重试。');
  }

  const sectionNames = SUMMARY_SECTION_TITLES.join('|');
  const headingPattern = new RegExp(
    `^\\s*#{1,6}\\s*(?:[0-9]+[.、)]?\\s*)?(${sectionNames})\\s*[:：]?\\s*$`
  );
  const inlinePattern = new RegExp(`^\\s*(${sectionNames})\\s*[:：]\\s*(.*)$`);
  const buckets = new Map<string, string[]>();
  let current: string | null = null;

  for (const line of normalized.split('\n')) {
    const heading = headingPattern.exec(line);
    if (heading) {
      current = heading[1];
      if (!buckets.has(current)) {
        buckets.set(current, []);
      }
      continue;
    }
    const inline = inlinePattern.exec(line);
    if (inline) {
      current = inline[1];
      if (!buckets.has(current)) {
        buckets.set(current, []);
      }
      if (inline[2].trim()) {
        buckets.get(current)!.push(inline[2].trim());
      }
      continue;
    }
    if (current) {
      buckets.get(current)!.push(line);
    }
  }

  const missing = SUMMARY_SECTION_TITLES.filter((title) => {
    const content = buckets.get(title)?.join('\n').trim() ?? '';
    return content.length === 0;
  });
  if (missing.length > 0) {
    throw new AppError(400, 'INVALID_SUMMARY_FORMAT', '模型总结未按固定五部分返回，请重试。');
  }

  const markdown = SUMMARY_SECTION_TITLES.map(
    (title) => `## ${title}\n\n${buckets.get(title)!.join('\n').trim()}`
  ).join('\n\n');
  for (const match of markdown.matchAll(/\[(\d+)\]/g)) {
    const number = Number(match[1]);
    if (!Number.isInteger(number) || number < 1 || number > nodeCount) {
      throw new AppError(400, 'INVALID_SUMMARY_CITATIONS', '模型总结引用了不存在的节点编号，请重试。');
    }
  }
  const confirmed = buckets.get('已确认的结论')!.join('\n');
  if (!/\[\d+\]/.test(confirmed) && !confirmed.includes('待验证')) {
    throw new AppError(400, 'INVALID_SUMMARY_CITATIONS', '模型总结的结论缺少节点编号，请重试。');
  }
  return markdown;
}

interface ThreadInfo {
  id: string;
  title: string;
}

export class ExportService {
  constructor(
    private readonly db: AppDatabase,
    private readonly context: ContextService,
    private readonly catalog: ModelCatalogService,
    private readonly modelClient: ModelClient,
    private readonly clock: Clock = systemClock
  ) {}

  exportContext(userId: string, threadId: string, nodeId: string): ExportResult {
    const preview = this.context.previewNode(userId, threadId, nodeId);
    const thread = this.getThread(userId, threadId);
    const graph = this.context.getGraph(threadId);
    const target = graph.get(nodeId);
    if (!target) {
      throw new AppError(404, 'NODE_NOT_FOUND', '节点不存在。');
    }
    const usage = this.getNodeUsage(userId, threadId, nodeId);
    const exportedAt = this.clock.now();
    const numbers = new Map(preview.numberedNodes.map((item) => [item.nodeId, item.number]));
    const body = preview.entries
      .map((entry) => this.renderContextEntry(entry, graph, numbers, 0))
      .filter(Boolean)
      .join('\n\n');
    const siblings = preview.excludedSiblings.length
      ? preview.excludedSiblings
          .map((item) => `- ${item.title}（共 ${item.descendantCount} 个节点）`)
          .join('\n')
      : '- 无';
    const lines = [
      `# 会话：${thread.title}`,
      '',
      `## 目标节点：${target.title}`,
      '',
      `- 导出时间：${exportedAt}`,
      `- 节点数：${preview.numberedNodes.length}`,
      `- 来源数：${target.kind === 'merge' ? target.sources.length : 0}`,
      `- Token 用量：${usageLabel(usage)}`,
      `- 实际模型：${modelLabel(target.modelSnapshot)}`,
      '',
      '## 上下文',
      '',
      body || '（空上下文）',
      '',
      '## 未进入上下文的兄弟分支',
      '',
      '以下分支仅展示，不属于当前上下文，也不会发送给模型。',
      '',
      siblings,
      ''
    ];
    return {
      filename: `${sanitizeFilenamePart(thread.title)}-当前上下文-${sanitizeFilenamePart(target.title)}-${exportedAt.slice(0, 10)}.md`,
      content: lines.join('\n'),
      mimeType: 'text/markdown; charset=utf-8'
    };
  }

  exportSubtree(userId: string, threadId: string, nodeId: string): ExportResult {
    this.context.previewNode(userId, threadId, nodeId);
    const thread = this.getThread(userId, threadId);
    const graph = this.context.getGraph(threadId);
    const root = graph.get(nodeId);
    if (!root) {
      throw new AppError(404, 'NODE_NOT_FOUND', '节点不存在。');
    }
    const order = this.subtreeOrder(root.id, graph);
    const numbers = new Map(order.map((id, index) => [id, index + 1]));
    const exportedAt = this.clock.now();
    const body = this.renderSubtree(root.id, graph, numbers, 0);
    const lines = [
      `# 会话：${thread.title}`,
      '',
      `## 子树根节点：${root.title}`,
      '',
      `- 导出时间：${exportedAt}`,
      `- 节点数：${order.length}`,
      `- 实际模型：${modelLabel(root.modelSnapshot)}`,
      '',
      body,
      ''
    ];
    return {
      filename: `${sanitizeFilenamePart(thread.title)}-子树-${sanitizeFilenamePart(root.title)}-${exportedAt.slice(0, 10)}.md`,
      content: lines.join('\n'),
      mimeType: 'text/markdown; charset=utf-8'
    };
  }

  previewSummary(userId: string, threadId: string, input: SummaryInput): SummaryPreview {
    return this.prepareSummary(userId, threadId, input).preview;
  }

  async summarize(userId: string, threadId: string, input: SummaryInput): Promise<SummaryResult> {
    const prepared = this.prepareSummary(userId, threadId, input);
    if (prepared.preview.budgetStatus === 'blocked') {
      throw new AppError(400, 'CONTEXT_BUDGET_EXCEEDED', prepared.preview.budgetMessage);
    }

    const response = await this.modelClient.complete({
      baseUrl: prepared.model.baseUrl,
      apiKey: prepared.model.apiKey,
      model: prepared.model.providerModel,
      messages: [
        { role: 'system', content: SUMMARY_SYSTEM_PROMPT },
        { role: 'user', content: prepared.material }
      ],
      maxOutput: prepared.model.maxOutput
    });
    const markdown = normalizeSummaryMarkdown(response.content, prepared.preview.nodeCount);
    const promptTokens = response.promptTokens ?? prepared.preview.estimatedInputTokens;
    const completionTokens = response.completionTokens ?? estimateTokens(markdown);
    const tokensEstimated = response.promptTokens === null || response.completionTokens === null;
    const costEstimate = computeUsageCost(prepared.model, promptTokens, completionTokens);
    const exportedAt = this.clock.now();
    return {
      filename: `${sanitizeFilenamePart(prepared.thread.title)}-模型总结-${sanitizeFilenamePart(prepared.target.title)}-${exportedAt.slice(0, 10)}.md`,
      markdown,
      model: prepared.modelSnapshot,
      promptTokens,
      completionTokens,
      tokensEstimated,
      costEstimate
    };
  }

  private prepareSummary(userId: string, threadId: string, input: SummaryInput): {
    thread: ThreadInfo;
    target: GraphNode;
    model: ResolvedModel;
    modelSnapshot: ModelSnapshot;
    material: string;
    preview: SummaryPreview;
  } {
    const thread = this.getThread(userId, threadId);
    const graph = this.context.getGraph(threadId);
    const target = graph.get(input.nodeId);
    if (!target) {
      throw new AppError(404, 'NODE_NOT_FOUND', '节点不存在。');
    }
    if (target.status !== 'completed') {
      throw new AppError(400, 'NODE_NOT_COMPLETED', '只有已完成节点可以生成总结。');
    }

    let material: string;
    let nodeCount: number;
    if (input.scope === 'context') {
      const contextPreview = this.context.previewNode(userId, threadId, input.nodeId);
      material = contextPreview.promptText;
      nodeCount = contextPreview.numberedNodes.length;
    } else {
      const subtree = this.buildSubtreeMaterial(target.id, graph);
      material = subtree.material;
      nodeCount = subtree.nodeCount;
    }

    const resolved = this.catalog.resolveModelForUser(userId, input.model);
    const modelSnapshot = this.catalog.toModelSnapshot(resolved);
    const estimatedInputTokens = estimateMessagesTokens([
      { content: SUMMARY_SYSTEM_PROMPT },
      { content: material }
    ]);
    const budget = computeBudget(estimatedInputTokens, modelSnapshot.contextWindow, modelSnapshot.maxOutput);
    const preview: SummaryPreview = {
      nodeId: target.id,
      scope: input.scope,
      nodeCount,
      model: modelSnapshot,
      estimatedInputTokens,
      ...budget,
      maxCostEstimate: computeUsageCost(modelSnapshot, estimatedInputTokens, modelSnapshot.maxOutput)
    };
    return {
      thread,
      target,
      model: resolved,
      modelSnapshot,
      material,
      preview
    };
  }

  private renderContextEntry(
    entry: ContextEntry,
    graph: Map<string, GraphNode>,
    numbers: Map<string, number>,
    depth: number
  ): string {
    if (entry.kind === 'node') {
      const node = graph.get(entry.nodeId);
      return node ? this.renderNodeBlock(node, numbers.get(node.id) ?? 0, 3 + depth) : '';
    }
    const lines: string[] = [];
    const headingLevel = Math.min(6, 3 + depth);
    if (entry.common.length > 0) {
      lines.push(`${'#'.repeat(headingLevel)} 共同上下文（只出现一次）`, '');
      lines.push(
        entry.common
          .map((child) => this.renderContextEntry(child, graph, numbers, depth + 1))
          .filter(Boolean)
          .join('\n\n')
      );
      lines.push('');
    }
    entry.sources.forEach((source, index) => {
      const sourceTitle = graph.get(source.sourceNodeId)?.title ?? '未知来源';
      lines.push(`${'#'.repeat(headingLevel)} 来源 ${index + 1}：${sourceTitle}`, '');
      lines.push(
        source.entries
          .map((child) => this.renderContextEntry(child, graph, numbers, depth + 1))
          .filter(Boolean)
          .join('\n\n') || '（该来源没有新增节点）'
      );
      lines.push('');
    });
    const mergeNode = graph.get(entry.nodeId);
    if (mergeNode) {
      lines.push(this.renderNodeBlock(mergeNode, numbers.get(mergeNode.id) ?? 0, headingLevel));
    }
    return lines.join('\n').trim();
  }

  private renderNodeBlock(node: GraphNode, number: number, headingLevel: number): string {
    const heading = '#'.repeat(Math.min(6, headingLevel));
    return [
      `${heading} [${number}] ${node.title}（${nodeKindLabel(node.kind)}）`,
      '',
      `**状态**：${nodeStatusLabel(node.status)}`,
      '',
      `**模型**：${modelLabel(node.modelSnapshot)}`,
      '',
      '**问题**',
      '',
      node.question,
      '',
      '**回答**',
      '',
      node.answer || '（无回答）'
    ].join('\n');
  }

  private subtreeOrder(rootId: string, graph: Map<string, GraphNode>): string[] {
    const order: string[] = [];
    const seen = new Set<string>();
    const visit = (id: string): void => {
      if (seen.has(id)) {
        return;
      }
      seen.add(id);
      order.push(id);
      for (const child of this.getChildren(id, graph)) {
        visit(child.id);
      }
    };
    visit(rootId);
    return order;
  }

  private getChildren(nodeId: string, graph: Map<string, GraphNode>): GraphNode[] {
    return [...graph.values()]
      .filter((candidate) => candidate.parentId === nodeId)
      .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id.localeCompare(b.id)));
  }

  private renderSubtree(
    nodeId: string,
    graph: Map<string, GraphNode>,
    numbers: Map<string, number>,
    depth: number
  ): string {
    const node = graph.get(nodeId);
    if (!node) {
      return '';
    }
    const number = numbers.get(node.id) ?? 0;
    const headingLevel = Math.min(6, 2 + depth * 2);
    const lines = [this.renderNodeBlock(node, number, headingLevel)];
    if (node.kind === 'merge') {
      lines.push('', '**合并来源**', '');
      for (const sourceId of node.sources) {
        const sourceNumber = numbers.get(sourceId);
        const source = graph.get(sourceId);
        if (sourceNumber !== undefined && source) {
          lines.push(`- [${sourceNumber}] ${source.title}`);
        } else {
          lines.push(`- 外部来源：${source?.title ?? '未知来源'}（id: ${sourceId}）`);
        }
      }
    }
    const children = this.getChildren(node.id, graph);
    if (children.length > 0) {
      lines.push('', '**后续分支**', '');
      children.forEach((child, index) => {
        const branchHeading = '#'.repeat(Math.min(6, headingLevel + 1));
        lines.push(`${branchHeading} 分支 ${index + 1}`, '', this.renderSubtree(child.id, graph, numbers, depth + 1), '');
      });
    }
    return lines.join('\n').trim();
  }

  private buildSubtreeMaterial(rootId: string, graph: Map<string, GraphNode>): {
    material: string;
    nodeCount: number;
  } {
    const order = this.subtreeOrder(rootId, graph);
    const numbers = new Map(order.map((id, index) => [id, index + 1]));
    const rendered = new Set<string>();
    const renderNode = (nodeId: string, depth: number): string => {
      if (rendered.has(nodeId)) {
        return '';
      }
      rendered.add(nodeId);
      const node = graph.get(nodeId);
      if (!node) {
        return '';
      }
      const indent = '  '.repeat(depth);
      const lines = [
        `${indent}[${numbers.get(node.id) ?? 0}] ${node.title}（${nodeKindLabel(node.kind)}）`,
        `${indent}问题：${node.question}`,
        `${indent}回答：${node.answer || '（无回答）'}`
      ];
      if (node.kind === 'merge') {
        lines.push(`${indent}合并来源：`);
        for (const sourceId of node.sources) {
          const source = graph.get(sourceId);
          const sourceNumber = numbers.get(sourceId);
          if (source && sourceNumber !== undefined) {
            lines.push(`${indent}  - [${sourceNumber}] ${source.title}`);
          } else {
            lines.push(`${indent}  - 外部来源：${source?.title ?? '未知来源'}`);
          }
        }
      }
      const children = this.getChildren(node.id, graph);
      if (children.length > 0) {
        lines.push(`${indent}后续分支：`);
        children.forEach((child, index) => {
          lines.push(`${indent}  分支 ${index + 1}：`);
          lines.push(renderNode(child.id, depth + 2));
        });
      }
      return lines.filter(Boolean).join('\n');
    };
    return { material: renderNode(rootId, 0), nodeCount: order.length };
  }

  private getThread(userId: string, threadId: string): ThreadInfo {
    const row = this.db
      .prepare('SELECT id, title FROM threads WHERE id = ? AND user_id = ?')
      .get(threadId, userId) as ThreadInfo | undefined;
    if (!row) {
      throw new AppError(404, 'THREAD_NOT_FOUND', '会话不存在。');
    }
    return row;
  }

  private getNodeUsage(userId: string, threadId: string, nodeId: string): {
    promptTokens: number | null;
    completionTokens: number | null;
    tokensEstimated: boolean;
  } {
    const row = this.db
      .prepare(
        `SELECT prompt_tokens, completion_tokens, tokens_estimated
         FROM nodes
         WHERE id = ? AND thread_id = ? AND user_id = ?`
      )
      .get(nodeId, threadId, userId) as NodeUsageRow | undefined;
    if (!row) {
      throw new AppError(404, 'NODE_NOT_FOUND', '节点不存在。');
    }
    return {
      promptTokens: row.prompt_tokens,
      completionTokens: row.completion_tokens,
      tokensEstimated: row.tokens_estimated === 1
    };
  }
}
