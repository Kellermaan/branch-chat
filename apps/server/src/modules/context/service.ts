import {
  computeBudget,
  estimateMessagesTokens,
  type ContextEntry,
  type ContextPreview,
  type ModelRef,
  type ModelSnapshot,
  type NodeKind,
  type NodeStatus,
  type NumberedContextNode
} from '@branch-chat/shared';
import type { AppDatabase } from '../persistence/db.js';
import { AppError } from '../infra/errors.js';
import type { ModelCatalogService } from '../model-catalog/service.js';

export const CONTEXT_SYSTEM_PROMPT =
  '你正在使用 Branch Chat。请严格依据提供的对话上下文回答当前问题。共同上下文只出现一次，各来源按标注顺序阅读；不要假设未提供的兄弟分支内容。信息不足时请明确说明。';
const PENDING_MERGE_NODE_ID = '__pending_merge__';

export interface GraphNode {
  id: string;
  threadId: string;
  parentId: string | null;
  kind: NodeKind;
  title: string;
  question: string;
  answer: string;
  status: NodeStatus;
  modelSnapshot: ModelSnapshot;
  createdAt: string;
  sources: string[];
}

interface ContextNodeRow {
  id: string;
  thread_id: string;
  parent_id: string | null;
  kind: NodeKind;
  title: string;
  question: string;
  answer: string;
  status: NodeStatus;
  model_snapshot: string;
  created_at: string;
}

interface ThreadRow {
  id: string;
  title: string;
  node_count: number;
  generating_node_id: string | null;
  created_at: string;
  updated_at: string;
  version: number;
}

export interface ContextPreviewInput {
  userId: string;
  threadId: string;
  parentId?: string | null;
  sourceNodeIds?: string[];
  question: string;
  model: ModelRef;
}

export interface ContextPreviewData extends ContextPreview {
  includedNodeIds: string[];
}

function collectEntryIds(entries: ContextEntry[], result: string[] = [], seen = new Set<string>()): string[] {
  for (const entry of entries) {
    if (entry.kind === 'node') {
      if (!seen.has(entry.nodeId)) {
        seen.add(entry.nodeId);
        result.push(entry.nodeId);
      }
      continue;
    }
    collectEntryIds(entry.common, result, seen);
    for (const source of entry.sources) {
      collectEntryIds(source.entries, result, seen);
    }
    if (!seen.has(entry.nodeId)) {
      seen.add(entry.nodeId);
      result.push(entry.nodeId);
    }
  }
  return result;
}

function filterEntriesByIds(entries: ContextEntry[], allowed: Set<string>, seen: Set<string>): ContextEntry[] {
  const result: ContextEntry[] = [];
  for (const entry of entries) {
    if (entry.kind === 'node') {
      if (allowed.has(entry.nodeId) && !seen.has(entry.nodeId)) {
        seen.add(entry.nodeId);
        result.push(entry);
      }
      continue;
    }

    if (allowed.has(entry.nodeId)) {
      const common = filterEntriesByIds(entry.common, allowed, seen);
      const sources = entry.sources.map((source) => ({
        sourceNodeId: source.sourceNodeId,
        entries: filterEntriesByIds(source.entries, allowed, seen)
      }));
      if (!seen.has(entry.nodeId)) {
        seen.add(entry.nodeId);
        result.push({ kind: 'merge', nodeId: entry.nodeId, common, sources });
      }
      continue;
    }

    result.push(...filterEntriesByIds(entry.common, allowed, seen));
    for (const source of entry.sources) {
      result.push(...filterEntriesByIds(source.entries, allowed, seen));
    }
  }
  return result;
}

function stripEmittedEntries(entries: ContextEntry[], emitted: Set<string>): ContextEntry[] {
  const result: ContextEntry[] = [];
  for (const entry of entries) {
    if (entry.kind === 'node') {
      if (!emitted.has(entry.nodeId)) {
        emitted.add(entry.nodeId);
        result.push(entry);
      }
      continue;
    }

    if (emitted.has(entry.nodeId)) {
      continue;
    }
    const common = stripEmittedEntries(entry.common, emitted);
    const sources = entry.sources.map((source) => ({
      sourceNodeId: source.sourceNodeId,
      entries: stripEmittedEntries(source.entries, emitted)
    }));
    if (!emitted.has(entry.nodeId)) {
      emitted.add(entry.nodeId);
      result.push({ kind: 'merge', nodeId: entry.nodeId, common, sources });
    }
  }
  return result;
}

function mergeCommonEntries(contexts: ContextEntry[][]): ContextEntry[] {
  if (contexts.length === 0) {
    return [];
  }
  const idSets = contexts.map((entries) => new Set(collectEntryIds(entries)));
  const allowed = new Set(idSets[0]);
  for (const set of idSets.slice(1)) {
    for (const id of [...allowed]) {
      if (!set.has(id)) {
        allowed.delete(id);
      }
    }
  }
  return filterEntriesByIds(contexts[0], allowed, new Set());
}

function buildPendingMergeEntry(
  common: ContextEntry[],
  sourceGroups: Array<{ sourceNodeId: string; entries: ContextEntry[] }>
): Extract<ContextEntry, { kind: 'merge' }> {
  return {
    kind: 'merge',
    nodeId: PENDING_MERGE_NODE_ID,
    common,
    sources: sourceGroups.map((group) => ({ ...group }))
  };
}

export class ContextService {
  constructor(
    private readonly db: AppDatabase,
    private readonly catalog: ModelCatalogService
  ) {}

  preview(input: ContextPreviewInput): ContextPreviewData {
    const thread = this.getOwnedThread(input.userId, input.threadId);
    const nodes = this.loadGraph(input.threadId);
    const resolved = this.catalog.resolveModelForUser(input.userId, input.model);
    const model = this.catalog.toModelSnapshot(resolved);

    if (input.sourceNodeIds !== undefined) {
      return this.previewMerge(thread, nodes, input, model);
    }

    const parent = input.parentId ? this.requireNode(nodes, input.parentId) : null;
    if (parent && parent.status !== 'completed') {
      throw new AppError(400, 'NODE_NOT_COMPLETED', '只有已完成节点可以作为继续提问的父节点。');
    }
    const parentEntries = parent ? this.buildNodeEntries(parent.id, nodes) : [];
    const parentIds = collectEntryIds(parentEntries);
    const question = input.question.trim();
    const promptText = this.formatEntries(parentEntries, nodes) + (question ? `\n\n当前问题：\n${question}` : '');
    const budget = this.computePreviewBudget(promptText, model);
    return {
      threadId: thread.id,
      mode: parent ? 'message' : 'root',
      entries: parentEntries,
      numberedNodes: this.numberEntries(parentEntries, nodes),
      commonNodeIds: parentIds,
      sourceGroups: [],
      excludedSiblings: this.findExcludedSiblings(parentEntries, nodes),
      ...budget,
      model,
      promptText,
      duplicateMerge: null,
      similarMerge: null,
      inclusionWarnings: [],
      includedNodeIds: parentIds
    };
  }

  previewNode(userId: string, threadId: string, nodeId: string): ContextPreviewData {
    const thread = this.getOwnedThread(userId, threadId);
    const nodes = this.loadGraph(threadId);
    const node = this.requireNode(nodes, nodeId);
    if (node.status !== 'completed') {
      throw new AppError(400, 'NODE_NOT_COMPLETED', '只有已完成节点可以查看完整上下文。');
    }
    const entries = this.buildNodeEntries(node.id, nodes);
    const includedNodeIds = collectEntryIds(entries);
    const mergeEntry =
      node.kind === 'merge'
        ? (entries[0] as Extract<ContextEntry, { kind: 'merge' }>)
        : null;
    const commonNodeIds = mergeEntry
      ? collectEntryIds(mergeEntry.common)
      : includedNodeIds.filter((id) => id !== node.id);
    const sourceGroups = mergeEntry
      ? mergeEntry.sources.map((source) => ({
          sourceNodeId: source.sourceNodeId,
          sourceTitle: nodes.get(source.sourceNodeId)?.title ?? '未知来源',
          addedNodeCount: collectEntryIds(source.entries).length,
          entries: source.entries
        }))
      : [];
    const promptText = this.formatEntries(entries, nodes);
    const budget = this.computePreviewBudget(promptText, node.modelSnapshot);
    return {
      threadId: thread.id,
      mode: node.kind === 'merge' ? 'merge' : 'node',
      entries,
      numberedNodes: this.numberEntries(entries, nodes),
      commonNodeIds,
      sourceGroups,
      excludedSiblings: this.findExcludedSiblings(entries, nodes),
      ...budget,
      model: node.modelSnapshot,
      promptText,
      duplicateMerge: null,
      similarMerge: null,
      inclusionWarnings: [],
      includedNodeIds
    };
  }

  buildPromptForNode(userId: string, threadId: string, nodeId: string): { promptText: string; entries: ContextEntry[]; nodes: Map<string, GraphNode> } {
    this.getOwnedThread(userId, threadId);
    const nodes = this.loadGraph(threadId);
    const entries = this.buildNodeEntries(nodeId, nodes);
    return { promptText: this.formatEntries(entries, nodes), entries, nodes };
  }

  getAncestorIds(threadId: string, nodeId: string): string[] {
    const nodes = this.loadGraph(threadId);
    const node = nodes.get(nodeId);
    if (!node) {
      return [];
    }
    const ids = new Set<string>();
    const visit = (id: string): void => {
      const current = nodes.get(id);
      if (!current) {
        return;
      }
      if (current.parentId) {
        ids.add(current.parentId);
        visit(current.parentId);
      }
      for (const sourceId of current.sources) {
        ids.add(sourceId);
        visit(sourceId);
      }
    };
    visit(nodeId);
    ids.delete(nodeId);
    return [...ids];
  }

  isAncestor(threadId: string, ancestorId: string, nodeId: string): boolean {
    return this.getAncestorIds(threadId, nodeId).includes(ancestorId);
  }

  getSubtreeCount(threadId: string, nodeId: string): number {
    const nodes = this.loadGraph(threadId);
    return this.countSubtree(nodeId, nodes);
  }

  getNodeIdsInSubtree(threadId: string, nodeId: string): string[] {
    const nodes = this.loadGraph(threadId);
    const result: string[] = [];
    const visit = (id: string): void => {
      const node = nodes.get(id);
      if (!node) {
        return;
      }
      result.push(id);
      for (const child of this.childrenOf(id, nodes)) {
        visit(child.id);
      }
    };
    visit(nodeId);
    return [...new Set(result)];
  }

  getGraph(threadId: string): Map<string, GraphNode> {
    return this.loadGraph(threadId);
  }

  private previewMerge(
    thread: ThreadRow,
    nodes: Map<string, GraphNode>,
    input: ContextPreviewInput,
    model: ModelSnapshot
  ): ContextPreviewData {
    const sourceIds = input.sourceNodeIds ?? [];
    if (sourceIds.length < 2) {
      throw new AppError(400, 'INVALID_MERGE_SOURCES', '合并至少需要 2 个已完成节点。');
    }
    if (new Set(sourceIds).size !== sourceIds.length) {
      throw new AppError(400, 'DUPLICATE_SOURCE', '合并来源不能重复。');
    }
    for (const sourceId of sourceIds) {
      const source = this.requireNode(nodes, sourceId);
      if (source.status !== 'completed') {
        throw new AppError(400, 'NODE_NOT_COMPLETED', '只有已完成节点可以作为合并来源。');
      }
    }

    const sourceContexts = sourceIds.map((sourceId) => this.buildNodeEntries(sourceId, nodes));
    const common = mergeCommonEntries(sourceContexts);
    const commonIds = new Set(collectEntryIds(common));
    const emitted = new Set(commonIds);
    const sourceGroups = sourceContexts.map((entries, index) => ({
      sourceNodeId: sourceIds[index],
      entries: stripEmittedEntries(entries, emitted)
    }));
    const mergeEntry = buildPendingMergeEntry(common, sourceGroups);
    const entries: ContextEntry[] = [mergeEntry];
    const question = input.question.trim();
    const numbered = this.numberEntries(entries, nodes);
    const numbers = new Map(numbered.map((item) => [item.nodeId, item.number]));
    const promptText = this.formatMergeEntry(mergeEntry, nodes, 0, numbers, true) + (question ? `\n\n当前问题：\n${question}` : '');
    const budget = this.computePreviewBudget(promptText, model);
    const duplicate = this.findMergeBySourcesAndQuestion(nodes, sourceIds, question);
    const similar = duplicate ? null : this.findMergeBySources(nodes, sourceIds);

    return {
      threadId: thread.id,
      mode: 'merge',
      entries,
      numberedNodes: numbered,
      commonNodeIds: [...commonIds],
      sourceGroups: mergeEntry.kind === 'merge'
        ? mergeEntry.sources.map((source) => ({
            sourceNodeId: source.sourceNodeId,
            sourceTitle: nodes.get(source.sourceNodeId)?.title ?? '未知来源',
            addedNodeCount: collectEntryIds(source.entries).length,
            entries: source.entries
          }))
        : [],
      excludedSiblings: this.findExcludedSiblings(entries, nodes),
      ...budget,
      model,
      promptText,
      duplicateMerge: duplicate
        ? { existingNodeId: duplicate.id, existingNodeTitle: duplicate.title }
        : null,
      similarMerge: similar ? { existingNodeId: similar.id, existingNodeTitle: similar.title } : null,
      inclusionWarnings: this.findInclusionWarnings(sourceIds, nodes),
      includedNodeIds: [...new Set(collectEntryIds(entries).filter((id) => id !== PENDING_MERGE_NODE_ID))]
    };
  }

  private buildNodeEntries(nodeId: string, nodes: Map<string, GraphNode>): ContextEntry[] {
    const node = nodes.get(nodeId);
    if (!node) {
      throw new AppError(404, 'NODE_NOT_FOUND', '节点不存在。');
    }
    if (node.kind === 'message') {
      const parentEntries = node.parentId ? this.buildNodeEntries(node.parentId, nodes) : [];
      return [...parentEntries, { kind: 'node', nodeId: node.id }];
    }

    const sourceContexts = node.sources.map((sourceId) => this.buildNodeEntries(sourceId, nodes));
    const common = mergeCommonEntries(sourceContexts);
    const commonIds = new Set(collectEntryIds(common));
    const emitted = new Set(commonIds);
    const sourceGroups = sourceContexts.map((entries, index) => ({
      sourceNodeId: node.sources[index],
      entries: stripEmittedEntries(entries, emitted)
    }));
    return [
      {
        kind: 'merge',
        nodeId: node.id,
        common,
        sources: sourceGroups
      }
    ];
  }

  private numberEntries(entries: ContextEntry[], nodes: Map<string, GraphNode>): NumberedContextNode[] {
    const ids = collectEntryIds(entries).filter((id) => nodes.has(id));
    return ids.map((id, index) => {
      const node = nodes.get(id)!;
      return {
        number: index + 1,
        nodeId: node.id,
        title: node.title,
        kind: node.kind,
        question: node.question,
        answer: node.answer,
        status: node.status,
        modelSnapshot: node.modelSnapshot
      };
    });
  }

  private formatEntries(entries: ContextEntry[], nodes: Map<string, GraphNode>): string {
    const numbered = this.numberEntries(entries, nodes);
    const numbers = new Map(numbered.map((item) => [item.nodeId, item.number]));
    return entries.map((entry) => this.formatEntry(entry, nodes, numbers, 0)).join('\n\n');
  }

  private formatEntry(
    entry: ContextEntry,
    nodes: Map<string, GraphNode>,
    numbers: Map<string, number>,
    depth: number
  ): string {
    if (entry.kind === 'node') {
      const node = nodes.get(entry.nodeId);
      if (!node) {
        return '';
      }
      return this.formatNode(node, numbers.get(node.id) ?? 0, depth);
    }
    return this.formatMergeEntry(entry, nodes, depth, numbers, false);
  }

  private formatMergeEntry(
    entry: Extract<ContextEntry, { kind: 'merge' }>,
    nodes: Map<string, GraphNode>,
    depth: number,
    numbers: Map<string, number>,
    pending: boolean
  ): string {
    const indent = '  '.repeat(depth);
    const lines: string[] = [];
    if (entry.common.length > 0) {
      lines.push(`${indent}共同上下文（只出现一次）：`);
      for (const child of entry.common) {
        const text = this.formatEntry(child, nodes, numbers, depth + 1);
        if (text) {
          lines.push(text);
        }
      }
    }
    entry.sources.forEach((source, index) => {
      const sourceTitle = nodes.get(source.sourceNodeId)?.title ?? '未知来源';
      lines.push(`${indent}来源 ${index + 1}（${sourceTitle}）：`);
      for (const child of source.entries) {
        const text = this.formatEntry(child, nodes, numbers, depth + 1);
        if (text) {
          lines.push(text);
        }
      }
    });
    if (!pending) {
      const node = nodes.get(entry.nodeId);
      if (node) {
        lines.push(`${indent}[${numbers.get(node.id) ?? '?'}] ${node.title}`);
        lines.push(`${indent}问题：${node.question}`);
        lines.push(`${indent}回答：${node.answer}`);
      }
    }
    return lines.join('\n');
  }

  private formatNode(node: GraphNode, number: number, depth: number): string {
    const indent = '  '.repeat(depth);
    return `${indent}[${number}] ${node.title}\n${indent}问题：${node.question}\n${indent}回答：${node.answer}`;
  }

  private computePreviewBudget(promptText: string, model: ModelSnapshot): Pick<ContextPreview,
    'estimatedInputTokens' | 'availableInputTokens' | 'budgetRatio' | 'budgetStatus' | 'budgetMessage'> {
    const estimatedInputTokens = estimateMessagesTokens([
      { content: CONTEXT_SYSTEM_PROMPT },
      { content: promptText }
    ]);
    const budget = computeBudget(estimatedInputTokens, model.contextWindow, model.maxOutput);
    return { estimatedInputTokens, ...budget };
  }

  private findExcludedSiblings(entries: ContextEntry[], nodes: Map<string, GraphNode>): Array<{
    nodeId: string;
    title: string;
    descendantCount: number;
  }> {
    const included = new Set(collectEntryIds(entries));
    const excluded = new Map<string, { nodeId: string; title: string; descendantCount: number }>();
    for (const nodeId of included) {
      const node = nodes.get(nodeId);
      if (!node) {
        continue;
      }
      for (const child of this.childrenOf(node.id, nodes)) {
        if (!included.has(child.id) && !excluded.has(child.id)) {
          excluded.set(child.id, {
            nodeId: child.id,
            title: child.title,
            descendantCount: this.countSubtree(child.id, nodes)
          });
        }
      }
    }
    return [...excluded.values()];
  }

  private findInclusionWarnings(sourceIds: string[], nodes: Map<string, GraphNode>): ContextPreview['inclusionWarnings'] {
    const warnings: ContextPreview['inclusionWarnings'] = [];
    for (let i = 0; i < sourceIds.length; i += 1) {
      for (let j = i + 1; j < sourceIds.length; j += 1) {
        const left = sourceIds[i];
        const right = sourceIds[j];
        if (this.isAncestorInGraph(left, right, nodes)) {
          warnings.push({ sourceNodeId: left, relatedNodeId: right, relation: 'ancestor' });
          warnings.push({ sourceNodeId: right, relatedNodeId: left, relation: 'descendant' });
        } else if (this.isAncestorInGraph(right, left, nodes)) {
          warnings.push({ sourceNodeId: right, relatedNodeId: left, relation: 'ancestor' });
          warnings.push({ sourceNodeId: left, relatedNodeId: right, relation: 'descendant' });
        }
      }
    }
    return warnings;
  }

  private isAncestorInGraph(ancestorId: string, nodeId: string, nodes: Map<string, GraphNode>): boolean {
    const visited = new Set<string>();
    const visit = (id: string): boolean => {
      if (visited.has(id)) {
        return false;
      }
      visited.add(id);
      const node = nodes.get(id);
      if (!node) {
        return false;
      }
      if (node.parentId) {
        if (node.parentId === ancestorId || visit(node.parentId)) {
          return true;
        }
      }
      for (const sourceId of node.sources) {
        if (sourceId === ancestorId || visit(sourceId)) {
          return true;
        }
      }
      return false;
    };
    return visit(nodeId);
  }

  private findMergeBySourcesAndQuestion(
    nodes: Map<string, GraphNode>,
    sourceIds: string[],
    question: string
  ): GraphNode | null {
    return this.findMergeBySources(nodes, sourceIds, question);
  }

  private findMergeBySources(
    nodes: Map<string, GraphNode>,
    sourceIds: string[],
    question?: string
  ): GraphNode | null {
    const matches = [...nodes.values()]
      .filter((node) => node.kind === 'merge')
      .filter((node) => node.sources.length === sourceIds.length)
      .filter((node) => node.sources.every((id, index) => id === sourceIds[index]))
      .filter((node) => question === undefined || node.question.trim() === question)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
    return matches[0] ?? null;
  }

  private childrenOf(nodeId: string, nodes: Map<string, GraphNode>): GraphNode[] {
    return [...nodes.values()]
      .filter((node) => node.parentId === nodeId)
      .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id.localeCompare(b.id)));
  }

  private countSubtree(nodeId: string, nodes: Map<string, GraphNode>, seen = new Set<string>()): number {
    if (seen.has(nodeId)) {
      return 0;
    }
    seen.add(nodeId);
    let count = 1;
    for (const child of this.childrenOf(nodeId, nodes)) {
      count += this.countSubtree(child.id, nodes, seen);
    }
    return count;
  }

  private getOwnedThread(userId: string, threadId: string): ThreadRow {
    const row = this.db
      .prepare(
        `SELECT t.id, t.title, t.version, t.created_at, t.updated_at,
                (SELECT COUNT(*) FROM nodes n WHERE n.thread_id = t.id) AS node_count,
                (SELECT n.id FROM nodes n WHERE n.thread_id = t.id AND n.status = 'generating' LIMIT 1)
                  AS generating_node_id
         FROM threads t
         WHERE t.id = ? AND t.user_id = ?`
      )
      .get(threadId, userId) as ThreadRow | undefined;
    if (!row) {
      throw new AppError(404, 'THREAD_NOT_FOUND', '会话不存在。');
    }
    return row;
  }

  private requireNode(nodes: Map<string, GraphNode>, nodeId: string): GraphNode {
    const node = nodes.get(nodeId);
    if (!node) {
      throw new AppError(404, 'NODE_NOT_FOUND', '节点不存在。');
    }
    return node;
  }

  private loadGraph(threadId: string): Map<string, GraphNode> {
    const rows = this.db
      .prepare('SELECT * FROM nodes WHERE thread_id = ? ORDER BY created_at, id')
      .all(threadId) as ContextNodeRow[];
    const sourceRows = this.db
      .prepare(
        `SELECT ns.node_id, ns.source_node_id
         FROM node_sources ns
         JOIN nodes n ON n.id = ns.node_id
         WHERE n.thread_id = ?
         ORDER BY ns.node_id, ns.position`
      )
      .all(threadId) as Array<{ node_id: string; source_node_id: string }>;
    const sourcesByNode = new Map<string, string[]>();
    for (const row of sourceRows) {
      const list = sourcesByNode.get(row.node_id) ?? [];
      list.push(row.source_node_id);
      sourcesByNode.set(row.node_id, list);
    }
    const nodes = new Map<string, GraphNode>();
    for (const row of rows) {
      nodes.set(row.id, {
        id: row.id,
        threadId: row.thread_id,
        parentId: row.parent_id,
        kind: row.kind,
        title: row.title,
        question: row.question,
        answer: row.answer,
        status: row.status,
        modelSnapshot: JSON.parse(row.model_snapshot) as ModelSnapshot,
        createdAt: row.created_at,
        sources: sourcesByNode.get(row.id) ?? []
      });
    }
    return nodes;
  }
}
