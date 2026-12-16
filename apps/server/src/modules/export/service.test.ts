import { describe, expect, it } from 'vitest';
import { AuthService } from '../auth/service.js';
import { ContextService } from '../context/service.js';
import { loadConfig } from '../infra/config.js';
import { MemoryEmailSender } from '../infra/email.js';
import { newId } from '../infra/crypto.js';
import { ModelCatalogService } from '../model-catalog/service.js';
import { createInMemoryDatabase } from '../persistence/db.js';
import { ThreadService } from '../threads/service.js';
import { ExportService } from './service.js';

const FIXED_NOW = '2026-12-16T08:30:00.000Z';

async function createFixture() {
  const db = createInMemoryDatabase();
  const emailSender = new MemoryEmailSender();
  const config = loadConfig({
    NODE_ENV: 'test',
    APP_ORIGIN: 'http://localhost:5173',
    ALLOW_DEV_EMAIL_PREVIEW: 'true',
    ALLOW_PRIVATE_MODEL_URLS: 'true'
  });
  const auth = new AuthService(db, config, emailSender);
  const admin = await auth.bootstrapAdmin('admin@example.com', 'admin-password-123');
  const register = async (email: string) => {
    const result = await auth.register({ email, password: 'password-12345' });
    return auth.verifyEmail(result.verificationToken!);
  };
  const user = await register('user@example.com');
  const otherUser = await register('other@example.com');
  const catalog = new ModelCatalogService(db, config, auth);
  const model = await catalog.createAdminModel(admin.id, {
    name: 'Export Model',
    baseUrl: 'http://127.0.0.1:11434/v1',
    providerModel: 'export-model',
    contextWindow: 32000,
    maxOutput: 4096,
    apiKey: 'sk-export-secret',
    currentPassword: 'admin-password-123',
    source: 'system'
  });
  const threads = new ThreadService(db);
  const thread = threads.createThread(user.id, { title: 'Roadmap: RDMA/Networking?' });
  const context = new ContextService(db, catalog);
  const service = new ExportService(db, context, { now: () => FIXED_NOW });
  const snapshot = JSON.stringify({
    modelId: model.modelId,
    source: 'system',
    name: model.name,
    providerModel: model.providerModel,
    contextWindow: model.contextWindow,
    maxOutput: model.maxOutput,
    inputPricePer1M: null,
    outputPricePer1M: null
  });

  const insertNode = (input: {
    id?: string;
    parentId?: string | null;
    kind?: 'message' | 'merge';
    title: string;
    question: string;
    answer: string;
    status?: 'generating' | 'completed' | 'stopped' | 'failed' | 'interrupted';
    sources?: string[];
    promptTokens?: number | null;
    completionTokens?: number | null;
    tokensEstimated?: boolean;
    createdAt: string;
  }) => {
    const id = input.id ?? newId();
    const status = input.status ?? 'completed';
    db.prepare(
      `INSERT INTO nodes
       (id, thread_id, user_id, parent_id, kind, title, question, answer, status, model_snapshot,
        prompt_tokens, completion_tokens, tokens_estimated, cost_estimate, error_message, version,
        created_at, updated_at, started_at, completed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 1, ?, ?, ?, ?)`
    ).run(
      id,
      thread.id,
      user.id,
      input.parentId ?? null,
      input.kind ?? 'message',
      input.title,
      input.question,
      input.answer,
      status,
      snapshot,
      input.promptTokens === undefined ? 10 : input.promptTokens,
      input.completionTokens === undefined ? 5 : input.completionTokens,
      input.tokensEstimated === false ? 0 : 1,
      input.createdAt,
      input.createdAt,
      status === 'completed' ? input.createdAt : null,
      status === 'completed' ? input.createdAt : null
    );
    input.sources?.forEach((sourceId, position) => {
      db.prepare('INSERT INTO node_sources (node_id, source_node_id, position) VALUES (?, ?, ?)').run(
        id,
        sourceId,
        position
      );
    });
    return id;
  };

  const root = insertNode({
    title: 'Root',
    question: 'Root question',
    answer: 'ROOT_UNIQUE_ANSWER',
    createdAt: '2026-12-16T00:00:01.000Z'
  });
  const branchA = insertNode({
    parentId: root,
    title: 'Branch A',
    question: 'A question',
    answer: 'A_UNIQUE_ANSWER',
    createdAt: '2026-12-16T00:00:02.000Z'
  });
  const branchA1 = insertNode({
    parentId: branchA,
    title: 'Branch A1',
    question: 'A1 question',
    answer: 'A1_UNIQUE_ANSWER',
    createdAt: '2026-12-16T00:00:03.000Z'
  });
  const branchA2 = insertNode({
    parentId: branchA,
    title: 'Branch A2',
    question: 'A2 question',
    answer: 'A2_UNIQUE_ANSWER',
    createdAt: '2026-12-16T00:00:04.000Z'
  });
  const branchB = insertNode({
    parentId: root,
    title: 'Branch B',
    question: 'B question',
    answer: 'B_UNIQUE_ANSWER',
    createdAt: '2026-12-16T00:00:05.000Z'
  });
  const merge = insertNode({
    kind: 'merge',
    title: 'Merge AB',
    question: 'Merge A1 and B',
    answer: 'MERGE_UNIQUE_ANSWER',
    sources: [branchA1, branchB],
    createdAt: '2026-12-16T00:00:06.000Z'
  });
  const childOfMerge = insertNode({
    parentId: merge,
    title: 'Child of Merge',
    question: 'Continue merged',
    answer: 'CHILD_UNIQUE_ANSWER',
    createdAt: '2026-12-16T00:00:07.000Z'
  });
  const deepChild = insertNode({
    parentId: childOfMerge,
    title: 'Deep Child',
    question: 'Deep question',
    answer: 'DEEP_UNIQUE_ANSWER',
    createdAt: '2026-12-16T00:00:08.000Z'
  });
  const extraBranch = insertNode({
    parentId: merge,
    title: 'Extra Branch',
    question: 'Extra question',
    answer: 'EXTRA_UNIQUE_ANSWER',
    createdAt: '2026-12-16T00:00:09.000Z'
  });
  const outerMerge = insertNode({
    kind: 'merge',
    title: 'Outer merge',
    question: 'Merge nested and A2',
    answer: 'OUTER_UNIQUE_ANSWER',
    sources: [merge, branchA2],
    promptTokens: 123,
    completionTokens: 45,
    tokensEstimated: false,
    createdAt: '2026-12-16T00:00:10.000Z'
  });
  const stoppedNode = insertNode({
    parentId: root,
    title: 'Stopped branch',
    question: 'Stopped question',
    answer: 'STOPPED_PARTIAL',
    status: 'stopped',
    createdAt: '2026-12-16T00:00:11.000Z'
  });

  return {
    user,
    otherUser,
    thread,
    service,
    nodes: {
      root,
      branchA,
      branchA1,
      branchA2,
      branchB,
      merge,
      childOfMerge,
      deepChild,
      extraBranch,
      outerMerge,
      stoppedNode
    }
  };
}

describe('ExportService', () => {
  it('exports the current context with common nodes, nested source groups, and excluded siblings', async () => {
    const { user, thread, service, nodes } = await createFixture();
    const result = service.exportContext(user.id, thread.id, nodes.outerMerge);

    expect(result.mimeType).toBe('text/markdown; charset=utf-8');
    expect(result.filename).toBe('Roadmap_ RDMA_Networking_-当前上下文-Outer merge-2026-12-16.md');
    expect(result.content).toContain('# 会话：Roadmap: RDMA/Networking?');
    expect(result.content).toContain('## 目标节点：Outer merge');
    expect(result.content).toContain(`- 导出时间：${FIXED_NOW}`);
    expect(result.content).toContain('- 节点数：7');
    expect(result.content).toContain('- 来源数：2');
    expect(result.content).toContain('- Token 用量：输入 123 / 输出 45（服务返回实际值）');
    expect(result.content).toContain('Export Model（系统提供，export-model）');

    expect(result.content.match(/ROOT_UNIQUE_ANSWER/g)).toHaveLength(1);
    expect(result.content.match(/A_UNIQUE_ANSWER/g)).toHaveLength(1);
    expect(result.content).toContain('### 共同上下文（只出现一次）');
    expect(result.content).toContain('### 来源 1：Merge AB');
    expect(result.content).toContain('#### 来源 1：Branch A1');
    expect(result.content).toContain('#### 来源 2：Branch B');
    expect(result.content).toContain('#### [5] Merge AB（合并节点）');
    expect(result.content).toContain('### 来源 2：Branch A2');
    expect(result.content).toContain('### [7] Outer merge（合并节点）');
    expect(result.content.indexOf('### 来源 1：Merge AB')).toBeLessThan(
      result.content.indexOf('### 来源 2：Branch A2')
    );

    expect(result.content).toContain('## 未进入上下文的兄弟分支');
    expect(result.content).toContain('以下分支仅展示，不属于当前上下文，也不会发送给模型。');
    expect(result.content).toContain('- Child of Merge（共 2 个节点）');
    expect(result.content).not.toContain('CHILD_UNIQUE_ANSWER');
    expect(result.content).not.toContain('sk-export-secret');
  });

  it('exports a subtree once with branch sections and external merge sources', async () => {
    const { user, thread, service, nodes } = await createFixture();
    const result = service.exportSubtree(user.id, thread.id, nodes.merge);

    expect(result.filename).toBe('Roadmap_ RDMA_Networking_-子树-Merge AB-2026-12-16.md');
    expect(result.content).toContain('## 子树根节点：Merge AB');
    expect(result.content).toContain('- 节点数：4');
    expect(result.content).toContain('## [1] Merge AB（合并节点）');
    expect(result.content).toContain('**合并来源**');
    expect(result.content).toContain(`- 外部来源：Branch A1（id: ${nodes.branchA1}）`);
    expect(result.content).toContain(`- 外部来源：Branch B（id: ${nodes.branchB}）`);
    expect(result.content).toContain('### 分支 1');
    expect(result.content).toContain('#### [2] Child of Merge（普通节点）');
    expect(result.content).toContain('##### 分支 1');
    expect(result.content).toContain('###### [3] Deep Child（普通节点）');
    expect(result.content).toContain('### 分支 2');
    expect(result.content).toContain('#### [4] Extra Branch（普通节点）');
    expect(result.content.match(/\[1\] Merge AB（合并节点）/g)).toHaveLength(1);
    expect(result.content.match(/\[2\] Child of Merge（普通节点）/g)).toHaveLength(1);
    expect(result.content.match(/\[3\] Deep Child（普通节点）/g)).toHaveLength(1);
    expect(result.content.match(/\[4\] Extra Branch（普通节点）/g)).toHaveLength(1);
    expect(result.content).not.toContain('A1_UNIQUE_ANSWER');
    expect(result.content).not.toContain('B_UNIQUE_ANSWER');
    expect(result.content).not.toContain('sk-export-secret');
  });

  it('rejects incomplete export targets and cross-account access', async () => {
    const { user, otherUser, thread, service, nodes } = await createFixture();

    expect(() => service.exportContext(user.id, thread.id, nodes.stoppedNode)).toThrow('只有已完成节点');
    expect(() => service.exportSubtree(user.id, thread.id, nodes.stoppedNode)).toThrow('只有已完成节点');
    expect(() => service.exportContext(otherUser.id, thread.id, nodes.outerMerge)).toThrow('会话不存在');
    expect(() => service.exportSubtree(otherUser.id, thread.id, nodes.merge)).toThrow('会话不存在');
  });
});
