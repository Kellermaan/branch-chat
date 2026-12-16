import type { z } from 'zod';
import {
  NODE_TITLE_MAX_LENGTH,
  createNodeSchema,
  deleteNodeSchema,
  retryNodeSchema,
  truncateTitle,
  updateNodeSchema,
  type GenerationJobView,
  type ModelSnapshot,
  type NodeKind,
  type NodeSourceRef,
  type NodeStatus,
  type NodeView
} from '@branch-chat/shared';
import type { Clock } from '../infra/clock.js';
import { systemClock } from '../infra/clock.js';
import { newId } from '../infra/crypto.js';
import { AppError } from '../infra/errors.js';
import type { AppDatabase } from '../persistence/db.js';
import type { ModelCatalogService } from '../model-catalog/service.js';
import type { ResolvedModel } from '../model-catalog/service.js';
import { ContextService, type ContextPreviewData } from '../context/service.js';
import { insertGenerationJob, type GenerationJobManager } from '../jobs/service.js';

export type CreateMessageInput = z.infer<typeof createNodeSchema>;
export type RetryNodeInput = z.infer<typeof retryNodeSchema>;
export type RenameNodeInput = z.infer<typeof updateNodeSchema>;
export type DeleteNodeInput = z.infer<typeof deleteNodeSchema>;

interface ThreadRow {
  id: string;
  user_id: string;
  version: number;
  updated_at: string;
}

interface NodeRow {
  id: string;
  thread_id: string;
  user_id: string;
  parent_id: string | null;
  kind: NodeKind;
  title: string;
  question: string;
  answer: string;
  status: NodeStatus;
  model_snapshot: string;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  tokens_estimated: number;
  cost_estimate: number | null;
  error_message: string | null;
  version: number;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  completed_at: string | null;
}

interface SourceRow {
  node_id: string;
  source_node_id: string;
  position: number;
  title: string;
  status: NodeStatus;
}

interface NodeGraphRow {
  id: string;
  parent_id: string | null;
  kind: NodeKind;
  title: string;
  status: NodeStatus;
  answer: string;
}

export interface GenerationResult {
  node: NodeView;
  job: GenerationJobView;
}

export interface DeletePreview {
  nodeId: string;
  title: string;
  descendantCount: number;
  nodeCount: number;
  nodeIds: string[];
  nodes: Array<{ id: string; title: string; kind: NodeKind; status: NodeStatus }>;
  includesLongAnswer: boolean;
}

export interface GenerationNodeSpec {
  userId: string;
  threadId: string;
  kind: NodeKind;
  parentId: string | null;
  sourceNodeIds: string[];
  question: string;
  model: ResolvedModel;
  preview: ContextPreviewData;
  title?: string;
}

export class ConversationService {
  constructor(
    private readonly db: AppDatabase,
    private readonly catalog: ModelCatalogService,
    private readonly context: ContextService,
    private readonly jobs: GenerationJobManager,
    private readonly clock: Clock = systemClock
  ) {}

  createMessageNode(userId: string, threadId: string, input: CreateMessageInput): GenerationResult {
    this.getOwnedThread(userId, threadId);
    this.assertNoGeneratingNode(threadId);

    const parent = input.parentId ? this.getNode(threadId, input.parentId) : null;
    if (parent && parent.status !== 'completed') {
      throw new AppError(400, 'NODE_NOT_COMPLETED', '只有已完成节点可以作为继续提问的父节点。');
    }
    if (!parent) {
      const existingRoot = this.db
        .prepare("SELECT id FROM nodes WHERE thread_id = ? AND parent_id IS NULL AND kind = 'message'")
        .get(threadId);
      if (existingRoot) {
        throw new AppError(400, 'PARENT_REQUIRED', '会话已有根节点，请选择已完成节点继续提问。');
      }
    }

    const resolved = this.catalog.resolveModelForUser(userId, input.model);
    const preview = this.context.preview({
      userId,
      threadId,
      parentId: input.parentId ?? null,
      question: input.question,
      model: input.model
    });
    this.assertBudget(preview);
    return this.createGenerationNode({
      userId,
      threadId,
      kind: 'message',
      parentId: parent?.id ?? null,
      sourceNodeIds: [],
      question: input.question,
      model: resolved,
      preview,
      title: truncateTitle(input.question, NODE_TITLE_MAX_LENGTH)
    });
  }

  createGenerationNode(spec: GenerationNodeSpec): GenerationResult {
    const thread = this.getOwnedThread(spec.userId, spec.threadId);
    this.assertNoGeneratingNode(spec.threadId);
    this.assertBudget(spec.preview);

    const nodeId = newId();
    const now = this.clock.now();
    const snapshot = this.catalog.toModelSnapshot(spec.model);
    let jobId = '';

    try {
      this.db.transaction(() => {
        const threadUpdate = this.db
          .prepare('UPDATE threads SET updated_at = ?, version = version + 1 WHERE id = ? AND user_id = ? AND version = ?')
          .run(now, spec.threadId, spec.userId, thread.version);
        if (threadUpdate.changes === 0) {
          throw new AppError(409, 'VERSION_CONFLICT', '会话已在其他位置更新，请刷新后重试。');
        }
        this.db
          .prepare(
            `INSERT INTO nodes
             (id, thread_id, user_id, parent_id, kind, title, question, answer, status, model_snapshot,
              prompt_tokens, completion_tokens, tokens_estimated, cost_estimate, error_message, version,
              created_at, updated_at, started_at, completed_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, '', 'generating', ?, NULL, NULL, 1, NULL, NULL, 1, ?, ?, ?, NULL)`
          )
          .run(
            nodeId,
            spec.threadId,
            spec.userId,
            spec.parentId,
            spec.kind,
            spec.title ?? truncateTitle(spec.question, NODE_TITLE_MAX_LENGTH),
            spec.question,
            JSON.stringify(snapshot),
            now,
            now,
            now
          );
        const insertSource = this.db.prepare(
          'INSERT INTO node_sources (node_id, source_node_id, position) VALUES (?, ?, ?)'
        );
        spec.sourceNodeIds.forEach((sourceNodeId, position) => {
          insertSource.run(nodeId, sourceNodeId, position);
        });
        jobId = insertGenerationJob(this.db, {
          nodeId,
          threadId: spec.threadId,
          userId: spec.userId,
          modelSnapshot: snapshot,
          now
        });
      })();
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      if ((error as { code?: string }).code?.startsWith('SQLITE_CONSTRAINT')) {
        this.assertNoGeneratingNode(spec.threadId);
        throw new AppError(409, 'THREAD_GENERATING', '当前会话正在生成，请等待或停止。');
      }
      throw error;
    }

    this.jobs.enqueue({
      jobId,
      nodeId,
      threadId: spec.threadId,
      userId: spec.userId,
      promptText: spec.preview.promptText,
      model: spec.model,
      estimatedInputTokens: spec.preview.estimatedInputTokens
    });
    return {
      node: this.getNodeView(spec.userId, spec.threadId, nodeId),
      job: this.jobs.getJob(jobId)!
    };
  }

  retryNode(userId: string, threadId: string, nodeId: string, input: RetryNodeInput): GenerationResult {
    this.getOwnedThread(userId, threadId);
    const node = this.getNode(threadId, nodeId);
    if (node.user_id !== userId) {
      throw new AppError(404, 'NODE_NOT_FOUND', '节点不存在。');
    }
    if (node.status === 'completed' || node.status === 'generating') {
      throw new AppError(400, 'NODE_NOT_RETRYABLE', '只有已停止、生成失败或已中断的节点可以重试。');
    }
    if (node.version !== input.version) {
      throw new AppError(409, 'VERSION_CONFLICT', '节点已在其他位置更新，请刷新后重试。');
    }
    this.assertNoGeneratingNode(threadId);

    const sourceNodeIds = this.getNodeSourceIds(nodeId);
    const preview = this.context.preview({
      userId,
      threadId,
      ...(node.kind === 'merge' ? { sourceNodeIds } : { parentId: node.parent_id }),
      question: node.question,
      model: input.model
    });
    this.assertBudget(preview);
    const resolved = this.catalog.resolveModelForUser(userId, input.model);
    const snapshot = this.catalog.toModelSnapshot(resolved);
    const now = this.clock.now();
    let jobId = '';

    this.db.transaction(() => {
      const update = this.db
        .prepare(
          `UPDATE nodes
           SET answer = '', status = 'generating', model_snapshot = ?, prompt_tokens = NULL,
               completion_tokens = NULL, tokens_estimated = 1, cost_estimate = NULL, error_message = NULL,
               started_at = ?, completed_at = NULL, updated_at = ?, version = version + 1
           WHERE id = ? AND thread_id = ? AND user_id = ? AND version = ?
             AND status IN ('stopped', 'failed', 'interrupted')`
        )
        .run(JSON.stringify(snapshot), now, now, nodeId, threadId, userId, input.version);
      if (update.changes === 0) {
        throw new AppError(409, 'VERSION_CONFLICT', '节点已在其他位置更新，请刷新后重试。');
      }
      this.db
        .prepare('UPDATE threads SET updated_at = ?, version = version + 1 WHERE id = ? AND user_id = ?')
        .run(now, threadId, userId);
      jobId = insertGenerationJob(this.db, {
        nodeId,
        threadId,
        userId,
        modelSnapshot: snapshot,
        now
      });
    })();

    this.jobs.enqueue({
      jobId,
      nodeId,
      threadId,
      userId,
      promptText: preview.promptText,
      model: resolved,
      estimatedInputTokens: preview.estimatedInputTokens
    });
    return {
      node: this.getNodeView(userId, threadId, nodeId),
      job: this.jobs.getJob(jobId)!
    };
  }

  stopNode(userId: string, threadId: string, nodeId: string): GenerationResult {
    const job = this.jobs.stopByNode(userId, threadId, nodeId);
    return {
      node: this.getNodeView(userId, threadId, nodeId),
      job
    };
  }

  renameNode(userId: string, threadId: string, nodeId: string, input: RenameNodeInput): NodeView {
    this.getOwnedThread(userId, threadId);
    const node = this.getNode(threadId, nodeId);
    if (node.user_id !== userId) {
      throw new AppError(404, 'NODE_NOT_FOUND', '节点不存在。');
    }
    if (node.version !== input.version) {
      throw new AppError(409, 'VERSION_CONFLICT', '节点已在其他位置更新，请刷新后重试。');
    }
    const now = this.clock.now();
    const result = this.db
      .prepare(
        `UPDATE nodes SET title = ?, updated_at = ?, version = version + 1
         WHERE id = ? AND thread_id = ? AND user_id = ? AND version = ?`
      )
      .run(input.title.trim(), now, nodeId, threadId, userId, input.version);
    if (result.changes === 0) {
      throw new AppError(409, 'VERSION_CONFLICT', '节点已在其他位置更新，请刷新后重试。');
    }
    return this.getNodeView(userId, threadId, nodeId);
  }

  getDeletePreview(userId: string, threadId: string, nodeId: string): DeletePreview {
    this.getOwnedThread(userId, threadId);
    const node = this.getNode(threadId, nodeId);
    if (node.user_id !== userId) {
      throw new AppError(404, 'NODE_NOT_FOUND', '节点不存在。');
    }
    const closure = this.computeDeletionClosure(threadId, nodeId);
    return {
      nodeId,
      title: node.title,
      descendantCount: Math.max(0, closure.length - 1),
      nodeCount: closure.length,
      nodeIds: closure.map((item) => item.id),
      nodes: closure.map((item) => ({
        id: item.id,
        title: item.title,
        kind: item.kind,
        status: item.status
      })),
      includesLongAnswer: closure.some((item) => item.answer.length > 500)
    };
  }

  deleteNode(
    userId: string,
    threadId: string,
    nodeId: string,
    input: DeleteNodeInput
  ): { deletedNodeIds: string[]; deletedNodeCount: number } {
    this.getOwnedThread(userId, threadId);
    const node = this.getNode(threadId, nodeId);
    if (node.user_id !== userId) {
      throw new AppError(404, 'NODE_NOT_FOUND', '节点不存在。');
    }
    if (node.version !== input.version) {
      throw new AppError(409, 'VERSION_CONFLICT', '节点已在其他位置更新，请刷新后重试。');
    }
    if (node.status === 'generating') {
      throw new AppError(409, 'NODE_GENERATING', '请先停止生成中的节点再删除。');
    }
    const closure = this.computeDeletionClosure(threadId, nodeId);
    const generating = closure.find((item) => item.status === 'generating');
    if (generating) {
      throw new AppError(409, 'SUBTREE_CONTAINS_GENERATING', '删除范围内存在生成中的节点，请先停止。', {
        generatingNodeIds: closure.filter((item) => item.status === 'generating').map((item) => item.id)
      });
    }
    if (closure.length > 1 && input.confirmSubtree !== true) {
      throw new AppError(409, 'SUBTREE_CONFIRMATION_REQUIRED', '删除非叶子节点需要确认将一并删除全部后代。', {
        descendantCount: closure.length - 1,
        nodeIds: closure.map((item) => item.id)
      });
    }

    const nodeIds = closure.map((item) => item.id);
    const placeholders = nodeIds.map(() => '?').join(', ');
    const now = this.clock.now();
    this.db.transaction(() => {
      this.db.prepare(`DELETE FROM nodes WHERE id IN (${placeholders})`).run(...nodeIds);
      this.db
        .prepare('UPDATE threads SET updated_at = ?, version = version + 1 WHERE id = ? AND user_id = ?')
        .run(now, threadId, userId);
    })();
    return { deletedNodeIds: nodeIds, deletedNodeCount: nodeIds.length };
  }

  getNodeView(userId: string, threadId: string, nodeId: string): NodeView {
    this.getOwnedThread(userId, threadId);
    const row = this.getNode(threadId, nodeId);
    if (row.user_id !== userId) {
      throw new AppError(404, 'NODE_NOT_FOUND', '节点不存在。');
    }
    return this.toNodeView(row, this.getNodeSources(nodeId));
  }

  private assertBudget(preview: ContextPreviewData): void {
    if (preview.budgetStatus === 'blocked') {
      throw new AppError(409, 'CONTEXT_BUDGET_EXCEEDED', preview.budgetMessage, {
        estimatedInputTokens: preview.estimatedInputTokens,
        availableInputTokens: preview.availableInputTokens,
        budgetRatio: preview.budgetRatio
      });
    }
  }

  private getOwnedThread(userId: string, threadId: string): ThreadRow {
    const row = this.db
      .prepare('SELECT id, user_id, version, updated_at FROM threads WHERE id = ? AND user_id = ?')
      .get(threadId, userId) as ThreadRow | undefined;
    if (!row) {
      throw new AppError(404, 'THREAD_NOT_FOUND', '会话不存在。');
    }
    return row;
  }

  private getNode(threadId: string, nodeId: string): NodeRow {
    const row = this.db
      .prepare('SELECT * FROM nodes WHERE id = ? AND thread_id = ?')
      .get(nodeId, threadId) as NodeRow | undefined;
    if (!row) {
      throw new AppError(404, 'NODE_NOT_FOUND', '节点不存在。');
    }
    return row;
  }

  private assertNoGeneratingNode(threadId: string): void {
    const generating = this.db
      .prepare("SELECT id FROM nodes WHERE thread_id = ? AND status = 'generating' LIMIT 1")
      .get(threadId) as { id: string } | undefined;
    if (generating) {
      throw new AppError(409, 'THREAD_GENERATING', '当前会话正在生成，请等待或停止。', {
        generatingNodeId: generating.id
      });
    }
  }

  private getNodeSourceIds(nodeId: string): string[] {
    return (
      this.db
        .prepare('SELECT source_node_id FROM node_sources WHERE node_id = ? ORDER BY position')
        .all(nodeId) as Array<{ source_node_id: string }>
    ).map((row) => row.source_node_id);
  }

  private getNodeSources(nodeId: string): NodeSourceRef[] {
    return (
      this.db
        .prepare(
          `SELECT ns.node_id, ns.source_node_id, ns.position, n.title, n.status
           FROM node_sources ns
           JOIN nodes n ON n.id = ns.source_node_id
           WHERE ns.node_id = ?
           ORDER BY ns.position`
        )
        .all(nodeId) as SourceRow[]
    ).map((row) => ({
      nodeId: row.source_node_id,
      title: row.title,
      position: row.position,
      status: row.status
    }));
  }

  private computeDeletionClosure(threadId: string, nodeId: string): NodeGraphRow[] {
    const rows = this.db
      .prepare('SELECT id, parent_id, kind, title, status, answer FROM nodes WHERE thread_id = ?')
      .all(threadId) as NodeGraphRow[];
    const sourcesByNode = new Map<string, string[]>();
    const sourceRows = this.db
      .prepare(
        `SELECT ns.node_id, ns.source_node_id
         FROM node_sources ns JOIN nodes n ON n.id = ns.node_id
         WHERE n.thread_id = ? ORDER BY ns.position`
      )
      .all(threadId) as Array<{ node_id: string; source_node_id: string }>;
    for (const row of sourceRows) {
      const list = sourcesByNode.get(row.node_id) ?? [];
      list.push(row.source_node_id);
      sourcesByNode.set(row.node_id, list);
    }

    const byId = new Map(rows.map((row) => [row.id, row]));
    const closure = new Set<string>([nodeId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const row of rows) {
        if (row.parent_id && closure.has(row.parent_id) && !closure.has(row.id)) {
          closure.add(row.id);
          changed = true;
        }
        const sources = sourcesByNode.get(row.id) ?? [];
        if (sources.some((sourceId) => closure.has(sourceId)) && !closure.has(row.id)) {
          closure.add(row.id);
          changed = true;
        }
      }
    }
    return [...closure].map((id) => byId.get(id)!).filter(Boolean);
  }

  private toNodeView(row: NodeRow, sources: NodeSourceRef[]): NodeView {
    return {
      id: row.id,
      threadId: row.thread_id,
      parentId: row.parent_id,
      kind: row.kind,
      title: row.title,
      question: row.question,
      answer: row.answer,
      status: row.status,
      modelSnapshot: JSON.parse(row.model_snapshot) as ModelSnapshot,
      promptTokens: row.prompt_tokens,
      completionTokens: row.completion_tokens,
      tokensEstimated: row.tokens_estimated === 1,
      costEstimate: row.cost_estimate,
      errorMessage: row.error_message,
      version: row.version,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      startedAt: row.started_at,
      completedAt: row.completed_at,
      sources
    };
  }
}
