import { estimateTokens, type GenerationJobView, type ModelSnapshot } from '@branch-chat/shared';
import { CONTEXT_SYSTEM_PROMPT } from '../context/service.js';
import type { Clock } from '../infra/clock.js';
import { systemClock } from '../infra/clock.js';
import { newId } from '../infra/crypto.js';
import { AppError } from '../infra/errors.js';
import type { ModelClient } from '../model-catalog/client.js';
import type { ResolvedModel } from '../model-catalog/service.js';
import type { AppDatabase } from '../persistence/db.js';

export interface GenerationJobEvent {
  type: 'job';
  job: GenerationJobView;
}

export interface JobThreadHooks {
  onThreadUpdated?: (threadId: string) => void;
  onRootCompleted?: (threadId: string, question: string) => void;
}

export interface EnqueueGenerationInput {
  jobId: string;
  nodeId: string;
  threadId: string;
  userId: string;
  promptText: string;
  model: ResolvedModel;
  estimatedInputTokens: number;
}

interface JobRow {
  id: string;
  node_id: string;
  thread_id: string;
  user_id: string;
  status: GenerationJobView['status'];
  model_snapshot: string;
  partial_answer: string;
  error_message: string | null;
  cancel_requested_at: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

interface NodeStateRow {
  id: string;
  thread_id: string;
  user_id: string;
  parent_id: string | null;
  kind: 'message' | 'merge';
  question: string;
  answer: string;
  status: string;
  version: number;
}

interface ActiveEntry {
  jobId: string;
  nodeId: string;
  threadId: string;
  userId: string;
  promptText: string;
  model: ResolvedModel;
  estimatedInputTokens: number;
  controller: AbortController;
  cancelled: boolean;
  partial: string;
  done: Promise<void>;
  resolveDone: () => void;
}

export function insertGenerationJob(
  db: AppDatabase,
  input: {
    nodeId: string;
    threadId: string;
    userId: string;
    modelSnapshot: ModelSnapshot;
    now: string;
  }
): string {
  const jobId = newId();
  db.prepare(
    `INSERT INTO generation_jobs
     (id, node_id, thread_id, user_id, status, model_snapshot, partial_answer, error_message,
      cancel_requested_at, created_at, started_at, finished_at)
     VALUES (?, ?, ?, ?, 'queued', ?, '', NULL, NULL, ?, NULL, NULL)`
  ).run(jobId, input.nodeId, input.threadId, input.userId, JSON.stringify(input.modelSnapshot), input.now);
  return jobId;
}

export function computeUsageCost(
  model: Pick<ResolvedModel, 'inputPricePer1M' | 'outputPricePer1M'>,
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

export class GenerationJobManager {
  private readonly active = new Map<string, ActiveEntry>();
  private readonly subscribers = new Map<string, Set<(event: GenerationJobEvent) => void>>();
  private readonly clock: Clock;

  constructor(
    private readonly db: AppDatabase,
    private readonly modelClient: ModelClient,
    options: { clock?: Clock; hooks?: JobThreadHooks } = {}
  ) {
    this.clock = options.clock ?? systemClock;
    this.hooks = options.hooks;
  }

  private readonly hooks?: JobThreadHooks;

  enqueue(input: EnqueueGenerationInput): void {
    if (this.active.has(input.jobId)) {
      return;
    }
    let resolveDone: () => void = () => undefined;
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });
    const entry: ActiveEntry = {
      ...input,
      controller: new AbortController(),
      cancelled: false,
      partial: '',
      done,
      resolveDone
    };
    this.active.set(input.jobId, entry);
    queueMicrotask(() => {
      void this.run(entry);
    });
  }

  getJob(jobId: string): GenerationJobView | null {
    const row = this.db.prepare('SELECT * FROM generation_jobs WHERE id = ?').get(jobId) as JobRow | undefined;
    return row ? this.toJobView(row) : null;
  }

  getLatestJobForThread(threadId: string): GenerationJobView | null {
    const row = this.db
      .prepare('SELECT * FROM generation_jobs WHERE thread_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1')
      .get(threadId) as JobRow | undefined;
    return row ? this.toJobView(row) : null;
  }

  getLatestJobForNode(nodeId: string): GenerationJobView | null {
    const row = this.db
      .prepare('SELECT * FROM generation_jobs WHERE node_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1')
      .get(nodeId) as JobRow | undefined;
    return row ? this.toJobView(row) : null;
  }

  subscribe(threadId: string, listener: (event: GenerationJobEvent) => void): () => void {
    const listeners = this.subscribers.get(threadId) ?? new Set();
    listeners.add(listener);
    this.subscribers.set(threadId, listeners);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) {
        this.subscribers.delete(threadId);
      }
    };
  }

  async waitForJob(jobId: string): Promise<GenerationJobView> {
    const entry = this.active.get(jobId);
    if (entry) {
      await entry.done;
    }
    const job = this.getJob(jobId);
    if (!job) {
      throw new AppError(404, 'JOB_NOT_FOUND', '生成任务不存在。');
    }
    return job;
  }

  stopByNode(userId: string, threadId: string, nodeId: string): GenerationJobView {
    const node = this.db
      .prepare('SELECT * FROM nodes WHERE id = ? AND thread_id = ? AND user_id = ?')
      .get(nodeId, threadId, userId) as NodeStateRow | undefined;
    if (!node) {
      throw new AppError(404, 'NODE_NOT_FOUND', '节点不存在。');
    }
    if (node.status !== 'generating') {
      throw new AppError(409, 'NODE_NOT_GENERATING', '当前节点没有正在进行的生成任务。');
    }
    const job = this.db
      .prepare(
        `SELECT * FROM generation_jobs
         WHERE node_id = ? AND status IN ('queued', 'running')
         ORDER BY created_at DESC, rowid DESC LIMIT 1`
      )
      .get(nodeId) as JobRow | undefined;
    if (!job) {
      throw new AppError(409, 'JOB_NOT_ACTIVE', '当前节点没有可停止的生成任务。');
    }

    const entry = this.active.get(job.id);
    let partial = node.answer;
    if (entry) {
      entry.cancelled = true;
      partial = entry.partial || partial;
      entry.controller.abort();
    }
    const now = this.clock.now();
    this.db.transaction(() => {
      const nodeUpdate = this.db
        .prepare(
          `UPDATE nodes
           SET status = 'stopped', answer = ?, error_message = NULL, completed_at = NULL,
               updated_at = ?, version = version + 1
           WHERE id = ? AND status = 'generating'`
        )
        .run(partial, now, nodeId);
      if (nodeUpdate.changes === 0) {
        throw new AppError(409, 'NODE_NOT_GENERATING', '当前节点没有正在进行的生成任务。');
      }
      this.db
        .prepare(
          `UPDATE generation_jobs
           SET status = 'stopped', partial_answer = ?, error_message = NULL,
               cancel_requested_at = ?, finished_at = ?
           WHERE id = ? AND status IN ('queued', 'running')`
        )
        .run(partial, now, now, job.id);
    })();
    this.hooks?.onThreadUpdated?.(threadId);
    this.emit(threadId, job.id);
    return this.getJob(job.id)!;
  }

  cancelActiveJobsForThread(threadId: string): void {
    for (const entry of this.active.values()) {
      if (entry.threadId === threadId) {
        entry.cancelled = true;
        entry.controller.abort();
      }
    }
  }

  cancelActiveJobsForUser(userId: string): void {
    for (const entry of this.active.values()) {
      if (entry.userId === userId) {
        entry.cancelled = true;
        entry.controller.abort();
      }
    }
  }

  recoverInterruptedJobs(): number {
    const now = this.clock.now();
    const nodes = this.db
      .prepare("SELECT * FROM nodes WHERE status = 'generating' ORDER BY created_at, id")
      .all() as NodeStateRow[];
    if (nodes.length === 0) {
      return 0;
    }
    const affectedThreads = new Set<string>();
    this.db.transaction(() => {
      for (const node of nodes) {
        const job = this.db
          .prepare(
            `SELECT * FROM generation_jobs
             WHERE node_id = ? AND status IN ('queued', 'running')
             ORDER BY created_at DESC, rowid DESC LIMIT 1`
          )
          .get(node.id) as JobRow | undefined;
        const partial = job && job.partial_answer.length > node.answer.length ? job.partial_answer : node.answer;
        const errorMessage = '服务异常导致生成中断，可原地重试。';
        this.db
          .prepare(
            `UPDATE nodes
             SET status = 'interrupted', answer = ?, error_message = ?, updated_at = ?, version = version + 1
             WHERE id = ? AND status = 'generating'`
          )
          .run(partial, errorMessage, now, node.id);
        if (job) {
          this.db
            .prepare(
              `UPDATE generation_jobs
               SET status = 'interrupted', partial_answer = ?, error_message = ?, finished_at = ?
               WHERE id = ? AND status IN ('queued', 'running')`
            )
            .run(partial, errorMessage, now, job.id);
        }
        affectedThreads.add(node.thread_id);
      }
    })();
    for (const threadId of affectedThreads) {
      this.hooks?.onThreadUpdated?.(threadId);
    }
    return nodes.length;
  }

  private async run(entry: ActiveEntry): Promise<void> {
    try {
      if (entry.cancelled) {
        return;
      }
      const now = this.clock.now();
      this.db.transaction(() => {
        const jobUpdate = this.db
          .prepare(
            `UPDATE generation_jobs
             SET status = 'running', started_at = ?, error_message = NULL
             WHERE id = ? AND status = 'queued'`
          )
          .run(now, entry.jobId);
        if (jobUpdate.changes === 0) {
          entry.cancelled = true;
          return;
        }
        this.db
          .prepare(
            `UPDATE nodes
             SET status = 'generating', started_at = COALESCE(started_at, ?), updated_at = ?,
                 version = version + 1
             WHERE id = ? AND status = 'generating'`
          )
          .run(now, now, entry.nodeId);
      })();
      if (entry.cancelled) {
        return;
      }
      this.hooks?.onThreadUpdated?.(entry.threadId);
      this.emit(entry.threadId, entry.jobId);

      const result = await this.modelClient.complete({
        baseUrl: entry.model.baseUrl,
        apiKey: entry.model.apiKey,
        model: entry.model.providerModel,
        messages: [
          { role: 'system', content: CONTEXT_SYSTEM_PROMPT },
          { role: 'user', content: entry.promptText }
        ],
        maxOutput: entry.model.maxOutput,
        signal: entry.controller.signal,
        onToken: (token) => {
          if (entry.cancelled || !token) {
            return;
          }
          entry.partial += token;
          this.persistPartial(entry, entry.partial);
        }
      });
      if (entry.cancelled) {
        return;
      }

      const content = result.content || entry.partial;
      const promptTokens = result.promptTokens ?? entry.estimatedInputTokens;
      const completionTokens = result.completionTokens ?? estimateTokens(content);
      const tokensEstimated = result.promptTokens === null || result.completionTokens === null;
      const costEstimate = computeUsageCost(entry.model, promptTokens, completionTokens);
      const finishedAt = this.clock.now();
      this.db.transaction(() => {
        const nodeUpdate = this.db
          .prepare(
            `UPDATE nodes
             SET answer = ?, status = 'completed', prompt_tokens = ?, completion_tokens = ?,
                 tokens_estimated = ?, cost_estimate = ?, error_message = NULL, completed_at = ?,
                 updated_at = ?, version = version + 1
             WHERE id = ? AND status = 'generating'`
          )
          .run(
            content,
            promptTokens,
            completionTokens,
            tokensEstimated ? 1 : 0,
            costEstimate,
            finishedAt,
            finishedAt,
            entry.nodeId
          );
        if (nodeUpdate.changes === 0) {
          entry.cancelled = true;
          return;
        }
        this.db
          .prepare(
            `UPDATE generation_jobs
             SET status = 'completed', partial_answer = ?, error_message = NULL, finished_at = ?
             WHERE id = ? AND status IN ('queued', 'running')`
          )
          .run(content, finishedAt, entry.jobId);
      })();
      if (entry.cancelled) {
        return;
      }
      const completedNode = this.db
        .prepare('SELECT * FROM nodes WHERE id = ?')
        .get(entry.nodeId) as NodeStateRow | undefined;
      this.hooks?.onThreadUpdated?.(entry.threadId);
      if (completedNode?.kind === 'message' && completedNode.parent_id === null) {
        this.hooks?.onRootCompleted?.(entry.threadId, completedNode.question);
      }
      this.emit(entry.threadId, entry.jobId);
    } catch (error) {
      if (entry.cancelled) {
        return;
      }
      if (error instanceof Error && error.name === 'AbortError') {
        this.finalizeStopped(entry);
        return;
      }
      const message = error instanceof AppError ? error.message : '生成失败，请稍后重试。';
      const finishedAt = this.clock.now();
      const partial = entry.partial;
      this.db.transaction(() => {
        const nodeUpdate = this.db
          .prepare(
            `UPDATE nodes
             SET answer = ?, status = 'failed', error_message = ?, updated_at = ?, version = version + 1
             WHERE id = ? AND status = 'generating'`
          )
          .run(partial, message, finishedAt, entry.nodeId);
        if (nodeUpdate.changes === 0) {
          return;
        }
        this.db
          .prepare(
            `UPDATE generation_jobs
             SET status = 'failed', partial_answer = ?, error_message = ?, finished_at = ?
             WHERE id = ? AND status IN ('queued', 'running')`
          )
          .run(partial, message, finishedAt, entry.jobId);
      })();
      this.hooks?.onThreadUpdated?.(entry.threadId);
      this.emit(entry.threadId, entry.jobId);
    } finally {
      this.active.delete(entry.jobId);
      entry.resolveDone();
    }
  }

  private persistPartial(entry: ActiveEntry, partial: string): void {
    const now = this.clock.now();
    this.db.transaction(() => {
      const nodeUpdate = this.db
        .prepare(
          `UPDATE nodes SET answer = ?, updated_at = ? WHERE id = ? AND status = 'generating'`
        )
        .run(partial, now, entry.nodeId);
      if (nodeUpdate.changes === 0) {
        entry.cancelled = true;
        entry.controller.abort();
        return;
      }
      this.db
        .prepare(
          `UPDATE generation_jobs SET partial_answer = ?, status = 'running'
           WHERE id = ? AND status IN ('queued', 'running')`
        )
        .run(partial, entry.jobId);
    })();
    if (!entry.cancelled) {
      this.emit(entry.threadId, entry.jobId);
    }
  }

  private finalizeStopped(entry: ActiveEntry): void {
    const now = this.clock.now();
    this.db.transaction(() => {
      const nodeUpdate = this.db
        .prepare(
          `UPDATE nodes
           SET status = 'stopped', answer = ?, error_message = NULL, updated_at = ?, version = version + 1
           WHERE id = ? AND status = 'generating'`
        )
        .run(entry.partial, now, entry.nodeId);
      if (nodeUpdate.changes === 0) {
        return;
      }
      this.db
        .prepare(
          `UPDATE generation_jobs
           SET status = 'stopped', partial_answer = ?, finished_at = ?, cancel_requested_at = ?
           WHERE id = ? AND status IN ('queued', 'running')`
        )
        .run(entry.partial, now, now, entry.jobId);
    })();
    this.hooks?.onThreadUpdated?.(entry.threadId);
    this.emit(entry.threadId, entry.jobId);
  }

  private emit(threadId: string, jobId: string): void {
    const job = this.getJob(jobId);
    const listeners = this.subscribers.get(threadId);
    if (!job || !listeners) {
      return;
    }
    const event: GenerationJobEvent = { type: 'job', job };
    for (const listener of listeners) {
      listener(event);
    }
  }

  private toJobView(row: JobRow): GenerationJobView {
    return {
      id: row.id,
      nodeId: row.node_id,
      status: row.status,
      partialAnswer: row.partial_answer,
      errorMessage: row.error_message,
      createdAt: row.created_at,
      startedAt: row.started_at,
      finishedAt: row.finished_at
    };
  }
}
