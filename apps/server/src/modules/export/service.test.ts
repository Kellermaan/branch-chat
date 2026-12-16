import { describe, expect, it } from 'vitest';
import { AuthService } from '../auth/service.js';
import { ContextService } from '../context/service.js';
import { loadConfig } from '../infra/config.js';
import { MemoryEmailSender } from '../infra/email.js';
import { newId } from '../infra/crypto.js';
import type { ChatCompletionRequest, ChatCompletionResult, ModelClient } from '../model-catalog/client.js';
import { ModelCatalogService } from '../model-catalog/service.js';
import { createInMemoryDatabase } from '../persistence/db.js';
import { ThreadService } from '../threads/service.js';
import { ExportService } from './service.js';

const FIXED_NOW = '2026-12-16T08:30:00.000Z';
const DEFAULT_SUMMARY_RESPONSE = `# 主题

RDMA registration

# 已确认的结论

- Memory registration is explicit [1].
- The merged answer summarizes the branch [2].

# 关键机制与心智模型

- Registration pins memory [1].

# 未解决的问题

- Teardown timing remains open [2].

# 下一步该问什么

- Ask about teardown [1].`;

class FakeModelClient implements ModelClient {
  calls: ChatCompletionRequest[] = [];
  result: ChatCompletionResult = {
    content: DEFAULT_SUMMARY_RESPONSE,
    promptTokens: 150,
    completionTokens: 60
  };

  async complete(request: ChatCompletionRequest): Promise<ChatCompletionResult> {
    this.calls.push(request);
    return this.result;
  }

  async testConnection(): Promise<void> {
    return undefined;
  }
}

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
    inputPricePer1M: 2,
    outputPricePer1M: 8,
    apiKey: 'sk-export-secret',
    currentPassword: 'admin-password-123',
    source: 'system'
  });
  const tinyModel = await catalog.createAdminModel(admin.id, {
    name: 'Tiny Export Model',
    baseUrl: 'http://127.0.0.1:11434/v1',
    providerModel: 'tiny-export-model',
    contextWindow: 512,
    maxOutput: 500,
    apiKey: 'sk-tiny-secret',
    currentPassword: 'admin-password-123',
    source: 'system'
  });
  const threads = new ThreadService(db);
  const thread = threads.createThread(user.id, { title: 'Roadmap: RDMA/Networking?' });
  const context = new ContextService(db, catalog);
  const fakeClient = new FakeModelClient();
  const service = new ExportService(db, context, catalog, fakeClient, { now: () => FIXED_NOW });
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
    db,
    user,
    otherUser,
    thread,
    service,
    fakeClient,
    modelRef: { id: model.modelId, source: 'system' as const },
    tinyModelRef: { id: tinyModel.modelId, source: 'system' as const },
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

  it('previews and generates a fixed-section context summary without writing to the canvas', async () => {
    const { db, user, otherUser, thread, service, fakeClient, modelRef, nodes } = await createFixture();
    const input = { nodeId: nodes.outerMerge, scope: 'context' as const, model: modelRef };
    const nodeCountBefore = (db.prepare('SELECT COUNT(*) AS count FROM nodes').get() as { count: number }).count;
    const jobCountBefore = (db.prepare('SELECT COUNT(*) AS count FROM generation_jobs').get() as { count: number }).count;

    const preview = service.previewSummary(user.id, thread.id, input);
    expect(preview).toMatchObject({
      nodeId: nodes.outerMerge,
      scope: 'context',
      nodeCount: 7,
      budgetStatus: 'normal',
      model: expect.objectContaining({ name: 'Export Model', source: 'system' })
    });
    expect(preview.maxCostEstimate).toBeGreaterThan(0);

    const result = await service.summarize(user.id, thread.id, input);
    expect(result.filename).toBe('Roadmap_ RDMA_Networking_-模型总结-Outer merge-2026-12-16.md');
    expect(result.markdown).toBe(`## 主题

RDMA registration

## 已确认的结论

- Memory registration is explicit [1].
- The merged answer summarizes the branch [2].

## 关键机制与心智模型

- Registration pins memory [1].

## 未解决的问题

- Teardown timing remains open [2].

## 下一步该问什么

- Ask about teardown [1].`);
    expect(result.promptTokens).toBe(150);
    expect(result.completionTokens).toBe(60);
    expect(result.tokensEstimated).toBe(false);
    expect(result.costEstimate).toBeCloseTo(0.00078, 8);

    expect(fakeClient.calls).toHaveLength(1);
    const request = fakeClient.calls[0];
    expect(request.messages[0].content).toContain('## 主题');
    expect(request.messages[0].content).toContain('## 已确认的结论');
    expect(request.messages[0].content).toContain('不得补充外部知识');
    const material = request.messages[1].content;
    expect(material).toContain('[1] Root');
    expect(material).toContain('共同上下文（只出现一次）');
    expect(material).toContain('来源 1（Merge AB）');
    expect(material).toContain('来源 2（Branch A2）');
    expect(material).toContain('OUTER_UNIQUE_ANSWER');
    expect(material).not.toContain('CHILD_UNIQUE_ANSWER');
    expect(material).not.toContain(FIXED_NOW);
    expect(material).not.toContain('sk-export-secret');
    expect(material).not.toContain('Export Model');

    expect((db.prepare('SELECT COUNT(*) AS count FROM nodes').get() as { count: number }).count).toBe(nodeCountBefore);
    expect((db.prepare('SELECT COUNT(*) AS count FROM generation_jobs').get() as { count: number }).count).toBe(
      jobCountBefore
    );
    expect(() => service.previewSummary(otherUser.id, thread.id, input)).toThrow('会话不存在');
  });

  it('summarizes a subtree with stable numbering, branch structure, and external sources only', async () => {
    const { user, thread, service, fakeClient, modelRef, nodes } = await createFixture();
    const input = { nodeId: nodes.merge, scope: 'subtree' as const, model: modelRef };

    const preview = service.previewSummary(user.id, thread.id, input);
    expect(preview).toMatchObject({ nodeId: nodes.merge, scope: 'subtree', nodeCount: 4 });
    fakeClient.result = {
      content: DEFAULT_SUMMARY_RESPONSE,
      promptTokens: null,
      completionTokens: null
    };
    const result = await service.summarize(user.id, thread.id, input);

    expect(result.promptTokens).toBe(preview.estimatedInputTokens);
    expect(result.completionTokens).toBeGreaterThan(0);
    expect(result.tokensEstimated).toBe(true);
    expect(result.costEstimate).not.toBeNull();
    expect(fakeClient.calls).toHaveLength(1);
    const material = fakeClient.calls[0].messages[1].content;
    expect(material).toContain('[1] Merge AB（合并节点）');
    expect(material).toContain('外部来源：Branch A1');
    expect(material).toContain('外部来源：Branch B');
    expect(material).toContain('分支 1：');
    expect(material).toContain('[2] Child of Merge（普通节点）');
    expect(material).toContain('[3] Deep Child（普通节点）');
    expect(material).toContain('分支 2：');
    expect(material).toContain('[4] Extra Branch（普通节点）');
    expect(material).not.toContain('A1_UNIQUE_ANSWER');
    expect(material).not.toContain('B_UNIQUE_ANSWER');
    expect(material).not.toContain('OUTER_UNIQUE_ANSWER');
    expect(material).not.toContain('A2_UNIQUE_ANSWER');
    expect(material).not.toContain(FIXED_NOW);
  });

  it('blocks oversized summaries before model calls and rejects malformed summaries', async () => {
    const { user, thread, service, fakeClient, modelRef, tinyModelRef, nodes } = await createFixture();
    const blockedInput = { nodeId: nodes.outerMerge, scope: 'context' as const, model: tinyModelRef };
    const blockedPreview = service.previewSummary(user.id, thread.id, blockedInput);
    expect(blockedPreview.budgetStatus).toBe('blocked');
    await expect(service.summarize(user.id, thread.id, blockedInput)).rejects.toMatchObject({
      code: 'CONTEXT_BUDGET_EXCEEDED'
    });
    expect(fakeClient.calls).toHaveLength(0);

    const validInput = { nodeId: nodes.outerMerge, scope: 'context' as const, model: modelRef };
    fakeClient.result = {
      content: '## 主题\n\nOnly one section',
      promptTokens: 1,
      completionTokens: 1
    };
    await expect(service.summarize(user.id, thread.id, validInput)).rejects.toMatchObject({
      code: 'INVALID_SUMMARY_FORMAT'
    });

    fakeClient.result = {
      content: DEFAULT_SUMMARY_RESPONSE.replaceAll('[1]', '[99]'),
      promptTokens: 1,
      completionTokens: 1
    };
    await expect(service.summarize(user.id, thread.id, validInput)).rejects.toMatchObject({
      code: 'INVALID_SUMMARY_CITATIONS'
    });

    await expect(
      service.summarize(user.id, thread.id, {
        nodeId: nodes.stoppedNode,
        scope: 'context',
        model: modelRef
      })
    ).rejects.toMatchObject({ code: 'NODE_NOT_COMPLETED' });
  });
});
