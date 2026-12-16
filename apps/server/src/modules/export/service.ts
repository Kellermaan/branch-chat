import {
  MODEL_SOURCE_LABELS,
  sanitizeFilenamePart,
  type ContextEntry,
  type ExportResult,
  type ModelSnapshot,
  type NodeKind,
  type NodeStatus
} from '@branch-chat/shared';
import type { Clock } from '../infra/clock.js';
import { systemClock } from '../infra/clock.js';
import { AppError } from '../infra/errors.js';
import type { AppDatabase } from '../persistence/db.js';
import type { ContextService, GraphNode } from '../context/service.js';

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

interface ThreadInfo {
  id: string;
  title: string;
}

export class ExportService {
  constructor(
    private readonly db: AppDatabase,
    private readonly context: ContextService,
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
    const children = new Map<string, GraphNode[]>();
    for (const node of graph.values()) {
      if (!node.parentId) {
        continue;
      }
      const list = children.get(node.parentId) ?? [];
      list.push(node);
      children.set(node.parentId, list);
    }
    for (const list of children.values()) {
      list.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id.localeCompare(b.id)));
    }
    const visit = (id: string): void => {
      if (seen.has(id)) {
        return;
      }
      seen.add(id);
      order.push(id);
      for (const child of children.get(id) ?? []) {
        visit(child.id);
      }
    };
    visit(rootId);
    return order;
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
    const children = [...graph.values()]
      .filter((candidate) => candidate.parentId === node.id)
      .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id.localeCompare(b.id)));
    if (children.length > 0) {
      lines.push('', '**后续分支**', '');
      children.forEach((child, index) => {
        const branchHeading = '#'.repeat(Math.min(6, headingLevel + 1));
        lines.push(`${branchHeading} 分支 ${index + 1}`, '', this.renderSubtree(child.id, graph, numbers, depth + 1), '');
      });
    }
    return lines.join('\n').trim();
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
