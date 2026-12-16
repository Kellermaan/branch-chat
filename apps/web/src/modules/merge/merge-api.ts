import type { GenerationJobView, ModelRef, NodeView } from '@branch-chat/shared';
import { apiRequest } from '../../lib/api';

export interface CreateMergeInput {
  sourceNodeIds: string[];
  question: string;
  model: ModelRef;
  allowDuplicate?: boolean;
}

export interface MergeResult {
  node: NodeView;
  job: GenerationJobView;
}

export const mergeApi = {
  create: (threadId: string, input: CreateMergeInput) =>
    apiRequest<MergeResult>(`/api/threads/${encodeURIComponent(threadId)}/merges`, {
      method: 'POST',
      body: input
    })
};
