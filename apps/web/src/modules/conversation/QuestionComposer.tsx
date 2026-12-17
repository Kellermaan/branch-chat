import { useEffect, useId, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { LoaderCircle, Send, X } from 'lucide-react';
import {
  QUESTION_MAX_LENGTH,
  type AvailableModel,
  type ModelRef,
  type NodeView,
  type ThreadDetail
} from '@branch-chat/shared';
import { ApiError } from '../../lib/api';
import { useDebouncedValue, useOnlineStatus } from '../../lib/hooks';
import { queryKeys } from '../../lib/query-keys';
import { ContextPreviewPanel } from '../context/ContextPreviewPanel';
import { useContextPreview } from '../context/useContextPreview';
import { ModelSelector } from '../models/ModelSelector';
import { isSameModelRef } from '../models/models-api';
import { conversationApi } from './conversation-api';
import './conversation.css';

export interface QuestionComposerProps {
  threadId: string;
  parentId: string | null;
  parentTitle?: string;
  availableModels: AvailableModel[];
  modelsLoading?: boolean;
  preferredModel: ModelRef | null;
  generating: boolean;
  variant: 'root' | 'continue';
  onCancel?: () => void;
  onCreated: (node: NodeView) => void;
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'THREAD_GENERATING') {
      return '当前会话正在生成，请等待完成或停止后再提交。';
    }
    if (error.code === 'CONTEXT_BUDGET_EXCEEDED') {
      return '上下文超过所选模型的可用输入上限，无法提交。';
    }
    return error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return '提交失败，请稍后重试。';
}

export function QuestionComposer({
  threadId,
  parentId,
  parentTitle,
  availableModels,
  modelsLoading = false,
  preferredModel,
  generating,
  variant,
  onCancel,
  onCreated
}: QuestionComposerProps) {
  const queryClient = useQueryClient();
  const online = useOnlineStatus();
  const textareaId = useId();
  const [question, setQuestion] = useState('');
  const [model, setModel] = useState<ModelRef | null>(preferredModel);
  const [modelTouched, setModelTouched] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!modelTouched && preferredModel && !isSameModelRef(model, preferredModel)) {
      setModel(preferredModel);
    }
  }, [model, modelTouched, preferredModel]);

  const debouncedQuestion = useDebouncedValue(question, 250);
  const previewQuery = useContextPreview({
    threadId,
    parentId,
    question: debouncedQuestion,
    model,
    enabled: Boolean(model)
  });

  const noModels = !modelsLoading && availableModels.length === 0;
  const budgetBlocked = previewQuery.data?.budgetStatus === 'blocked';
  const floatingRoot = variant === 'root' && Boolean(onCancel);
  const blockedReason = !online
    ? '当前离线，无法提交。已填写内容会保留到重新连接。'
    : generating
      ? '当前会话正在生成，请等待完成或停止后再提交。'
      : noModels
        ? '当前账号没有可用模型，请先在设置中添加自有模型或联系管理员授权。'
        : budgetBlocked
          ? '上下文超过所选模型的可用输入上限，无法提交。请缩短问题或切换更大窗口的模型。'
          : null;
  const submitDisabled =
    pending || Boolean(blockedReason) || !model || !question.trim();

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = question.trim();
    if (!trimmed || !model || pending || submitDisabled) {
      return;
    }
    setError(null);
    setPending(true);
    try {
      const result = await conversationApi.create(threadId, {
        parentId,
        question: trimmed,
        model
      });
      queryClient.setQueryData<ThreadDetail>(queryKeys.threads.detail(threadId), (current) =>
        current
          ? {
              thread: {
                ...current.thread,
                nodeCount: current.thread.nodeCount + 1,
                generatingNodeId: result.node.id,
                updatedAt: result.node.updatedAt
              },
              nodes: [...current.nodes, result.node]
            }
          : current
      );
      void queryClient.invalidateQueries({ queryKey: queryKeys.threads.list });
      void queryClient.invalidateQueries({ queryKey: ['context'] });
      setQuestion('');
      onCreated(result.node);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      className={`question-composer question-composer-${variant}${floatingRoot ? ' question-composer-floating' : ''}`}
      onSubmit={handleSubmit}
      aria-label={
        variant === 'continue' ? '继续提问输入区' : floatingRoot ? '新增根节点输入区' : '首问输入区'
      }
    >
      {variant === 'continue' ? (
        <div className="question-composer-head">
          <span className="question-composer-context" title={parentTitle}>
            继续提问{parentTitle ? ` · 基于“${parentTitle}”` : ''}
          </span>
          {onCancel ? (
            <button type="button" className="conversation-icon-button" onClick={onCancel} aria-label="取消继续提问" title="取消">
              <X size={16} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      ) : floatingRoot ? (
        <div className="question-composer-head">
          <span className="question-composer-context">新增根节点</span>
          {onCancel ? (
            <button
              type="button"
              className="conversation-icon-button"
              onClick={onCancel}
              aria-label="取消新增根节点"
              title="取消"
            >
              <X size={16} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      ) : (
        <h2 className="question-composer-title">开始提问</h2>
      )}

      {blockedReason ? (
        <p className="question-composer-note" role="status">{blockedReason}</p>
      ) : null}
      {error ? <div className="conversation-alert conversation-alert-error" role="alert">{error}</div> : null}

      <label className="question-composer-label" htmlFor={textareaId}>问题</label>
      <textarea
        id={textareaId}
        className="question-composer-textarea"
        value={question}
        rows={variant === 'root' ? 4 : 3}
        maxLength={QUESTION_MAX_LENGTH}
        placeholder="输入你的问题…"
        autoFocus={variant === 'continue' || floatingRoot}
        onChange={(event) => {
          setQuestion(event.target.value);
          setError(null);
        }}
        disabled={pending}
      />

      <ModelSelector
        models={availableModels}
        value={model}
        onChange={(next) => {
          setModelTouched(true);
          setModel(next);
        }}
        disabled={pending || modelsLoading}
        label="本次使用模型"
        id={`${textareaId}-model`}
        compact={variant === 'continue'}
        emptyMessage={
          modelsLoading
            ? '正在加载可用模型…'
            : '当前账号没有可用模型，请先在设置中添加自有模型或联系管理员授权。'
        }
      />

      <ContextPreviewPanel
        preview={previewQuery.data}
        loading={previewQuery.isPending || previewQuery.isFetching}
        error={previewQuery.error}
        question={question}
        compact={variant === 'continue'}
      />

      <div className="question-composer-actions">
        {onCancel ? (
          <button type="button" className="conversation-text-button" onClick={onCancel} disabled={pending}>
            取消
          </button>
        ) : (
          <span />
        )}
        <button type="submit" className="conversation-primary-button" disabled={submitDisabled}>
          {pending ? (
            <LoaderCircle className="conversation-spin" size={15} aria-hidden="true" />
          ) : (
            <Send size={15} aria-hidden="true" />
          )}
          {pending ? '正在提交…' : '提交提问'}
        </button>
      </div>
    </form>
  );
}
