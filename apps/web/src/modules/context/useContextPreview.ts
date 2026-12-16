import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { ModelRef } from '@branch-chat/shared';
import { queryKeys } from '../../lib/query-keys';
import { contextApi } from './context-api';

export function useContextPreview({
  threadId,
  parentId,
  sourceNodeIds,
  question,
  model,
  enabled = true
}: {
  threadId: string;
  parentId?: string | null;
  sourceNodeIds?: string[];
  question: string;
  model: ModelRef | null;
  enabled?: boolean;
}) {
  const modelKey = model ? `${model.source}:${model.id}` : '';
  return useQuery({
    queryKey: queryKeys.context.preview(
      threadId,
      parentId ?? null,
      sourceNodeIds ?? [],
      modelKey,
      question
    ),
    queryFn: () => contextApi.preview(threadId, {
      parentId: parentId ?? null,
      ...(sourceNodeIds ? { sourceNodeIds } : {}),
      question,
      model: model!
    }),
    enabled: Boolean(enabled && threadId && model),
    placeholderData: keepPreviousData
  });
}
