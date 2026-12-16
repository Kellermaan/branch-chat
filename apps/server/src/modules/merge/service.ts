import type { z } from 'zod';
import { NODE_TITLE_MAX_LENGTH, createMergeSchema, truncateTitle } from '@branch-chat/shared';
import { AppError } from '../infra/errors.js';
import type { ModelCatalogService } from '../model-catalog/service.js';
import type { ContextService } from '../context/service.js';
import type { ConversationService, GenerationResult } from '../conversation/service.js';

export type CreateMergeInput = z.infer<typeof createMergeSchema>;

export class MergeService {
  constructor(
    private readonly catalog: ModelCatalogService,
    private readonly context: ContextService,
    private readonly conversation: ConversationService
  ) {}

  createMerge(userId: string, threadId: string, input: CreateMergeInput): GenerationResult {
    const preview = this.context.preview({
      userId,
      threadId,
      sourceNodeIds: input.sourceNodeIds,
      question: input.question,
      model: input.model
    });
    if (preview.duplicateMerge && input.allowDuplicate !== true) {
      throw new AppError(
        409,
        'DUPLICATE_MERGE',
        '已存在相同来源顺序和问题的合并节点，请选择打开已有节点或仍然新建。',
        preview.duplicateMerge
      );
    }
    const resolved = this.catalog.resolveModelForUser(userId, input.model);
    return this.conversation.createGenerationNode({
      userId,
      threadId,
      kind: 'merge',
      parentId: null,
      sourceNodeIds: input.sourceNodeIds,
      question: input.question,
      model: resolved,
      preview,
      title: truncateTitle(input.question, NODE_TITLE_MAX_LENGTH)
    });
  }
}
