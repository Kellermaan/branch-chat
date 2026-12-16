import { useEffect, useId, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowDown, ArrowUp, GitMerge, LoaderCircle, X } from 'lucide-react';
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
import { mergeApi } from './merge-api';
import './merge.css';

export interface MergePanelProps {
  threadId: string;
  sourceNodeIds: string[];
  nodes: NodeView[];
  availableModels: AvailableModel[];
  modelsLoading?: boolean;
  preferredModel: ModelRef | null;
  generating: boolean;
  onCancel: () => void;
  onCreated: (node: NodeView) => void;
  onOpenNode: (nodeId: string) => void;
}

interface DuplicateInfo {
  existingNodeId: string;
  existingNodeTitle: string;
}

function duplicateFromError(error: unknown): DuplicateInfo | null {
  if (!(error instanceof ApiError) || error.code !== 'DUPLICATE_MERGE') {
    return null;
  }
  const details = error.details as Partial<DuplicateInfo> | null;
  if (
    details &&
    typeof details.existingNodeId === 'string' &&
    typeof details.existingNodeTitle === 'string'
  ) {
    return {
      existingNodeId: details.existingNodeId,
      existingNodeTitle: details.existingNodeTitle
    };
  }
  return null;
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError || error instanceof Error) {
    return error.message;
  }
  return '合并失败，请稍后重试。';
}

export function MergePanel({
  threadId,
  sourceNodeIds,
  nodes,
  availableModels,
  modelsLoading = false,
  preferredModel,
  generating,
  onCancel,
  onCreated,
  onOpenNode
}: MergePanelProps) {
  const queryClient = useQueryClient();
  const online = useOnlineStatus();
  const questionId = useId();
  const [orderedIds, setOrderedIds] = useState(() => [...sourceNodeIds]);
  const [question, setQuestion] = useState('');
  const [model, setModel] = useState<ModelRef | null>(preferredModel);
  const [modelTouched, setModelTouched] = useState(false);
  const [allowDuplicate, setAllowDuplicate] = useState(false);
  const [serverDuplicate, setServerDuplicate] = useState<DuplicateInfo | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!modelTouched && preferredModel && !isSameModelRef(model, preferredModel)) {
      setModel(preferredModel);
    }
  }, [model, modelTouched, preferredModel]);

  useEffect(() => {
    if (pending) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onCancel, pending]);

  const nodeMap = new Map(nodes.map((node) => [node.id, node]));
  const invalidSourceIds = orderedIds.filter((id) => nodeMap.get(id)?.status !== 'completed');
  const trimmedQuestion = question.trim();
  const debouncedQuestion = useDebouncedValue(trimmedQuestion, 250);
  const previewEnabled = orderedIds.length >= 2 && invalidSourceIds.length === 0 && Boolean(model);
  const previewQuery = useContextPreview({
    threadId,
    sourceNodeIds: orderedIds,
    question: debouncedQuestion,
    model,
    enabled: previewEnabled
  });
  const preview = previewQuery.data;
  const previewFresh = Boolean(
    preview &&
      !previewQuery.isFetching &&
      debouncedQuestion === trimmedQuestion &&
      orderedIds.length >= 2
  );
  const duplicateInfo = allowDuplicate
    ? null
    : serverDuplicate ?? (previewFresh ? preview?.duplicateMerge ?? null : null);
  const similarMerge = allowDuplicate || duplicateInfo || !previewFresh ? null : preview?.similarMerge ?? null;
  const inclusionWarnings = previewFresh
    ? (preview?.inclusionWarnings ?? []).filter((warning) => warning.relation === 'ancestor')
    : [];

  function resetDuplicateChoice() {
    setAllowDuplicate(false);
    setServerDuplicate(null);
    setError(null);
  }

  function moveSource(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= orderedIds.length) {
      return;
    }
    setOrderedIds((current) => {
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
    resetDuplicateChoice();
  }

  function removeSource(nodeId: string) {
    setOrderedIds((current) => current.filter((id) => id !== nodeId));
    resetDuplicateChoice();
  }

  const noModels = !modelsLoading && availableModels.length === 0;
  const budgetBlocked = preview?.budgetStatus === 'blocked';
  const blockedReason = !online
    ? '当前离线，无法提交合并。已填写内容会保留到重新连接。'
    : generating
      ? '当前会话正在生成，请等待完成或停止后再合并。'
      : orderedIds.length < 2
        ? '至少需要保留 2 个已完成来源。'
        : invalidSourceIds.length > 0
          ? '所选来源中包含未完成节点，请自行移除后再提交。'
          : noModels
            ? '当前账号没有可用模型，请先在设置中添加自有模型或联系管理员授权。'
            : budgetBlocked
              ? '合并上下文超过所选模型的可用输入上限，请调整来源、问题或切换模型。'
              : duplicateInfo
                ? '已存在相同合并，请先选择“打开已有节点”或“仍然新建”。'
                : null;
  const submitDisabled = pending || Boolean(blockedReason) || !model || !question.trim();

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = question.trim();
    if (!trimmed || !model || pending || submitDisabled) {
      return;
    }
    setError(null);
    setServerDuplicate(null);
    setPending(true);
    try {
      const result = await mergeApi.create(threadId, {
        sourceNodeIds: orderedIds,
        question: trimmed,
        model,
        ...(allowDuplicate ? { allowDuplicate: true } : {})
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
      onCreated(result.node);
    } catch (caught) {
      const duplicate = duplicateFromError(caught);
      if (duplicate) {
        setAllowDuplicate(false);
        setServerDuplicate(duplicate);
      } else {
        setError(errorMessage(caught));
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="merge-backdrop" role="presentation">
      <form className="merge-panel" role="dialog" aria-modal="true" aria-labelledby="merge-panel-title" onSubmit={handleSubmit}>
        <header className="merge-panel-head">
          <div>
            <GitMerge size={18} aria-hidden="true" />
            <h2 id="merge-panel-title">合并 {orderedIds.length} 个来源并提问</h2>
          </div>
          <button type="button" className="conversation-icon-button" onClick={onCancel} disabled={pending} aria-label="关闭合并面板" title="关闭">
            <X size={17} aria-hidden="true" />
          </button>
        </header>

        <div className="merge-panel-body">
          <section className="merge-section">
            <h3>来源与阅读顺序</h3>
            <ol className="merge-source-list">
              {orderedIds.map((nodeId, index) => {
                const node = nodeMap.get(nodeId);
                const group = preview?.sourceGroups.find((item) => item.sourceNodeId === nodeId);
                const title = node?.title ?? '未知节点';
                return (
                  <li key={nodeId} className={node?.status === 'completed' ? '' : 'merge-source-invalid'}>
                    <span className="merge-source-order">{index + 1}</span>
                    <div className="merge-source-main">
                      <strong>{title}</strong>
                      <span>
                        {node?.status !== 'completed'
                          ? '该节点不是已完成状态，不能作为合并来源'
                          : group
                            ? `新增 ${group.addedNodeCount} 个节点`
                            : '正在计算新增节点…'}
                      </span>
                    </div>
                    <div className="merge-source-actions">
                      <button type="button" onClick={() => moveSource(index, -1)} disabled={index === 0 || pending} aria-label={`上移来源 ${title}`} title="上移">
                        <ArrowUp size={14} aria-hidden="true" />
                      </button>
                      <button type="button" onClick={() => moveSource(index, 1)} disabled={index === orderedIds.length - 1 || pending} aria-label={`下移来源 ${title}`} title="下移">
                        <ArrowDown size={14} aria-hidden="true" />
                      </button>
                      <button type="button" onClick={() => removeSource(nodeId)} disabled={pending} aria-label={`移除来源 ${title}`} title="移除">
                        <X size={14} aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ol>
            {inclusionWarnings.length ? (
              <div className="merge-inclusion-warning" role="status">
                <AlertTriangle size={15} aria-hidden="true" />
                <div>
                  <strong>来源存在包含关系，已全部保留</strong>
                  <ul>
                    {inclusionWarnings.map((warning) => (
                      <li key={`${warning.sourceNodeId}:${warning.relatedNodeId}`}>
                        “{nodeMap.get(warning.sourceNodeId)?.title ?? '未知节点'}”与“{nodeMap.get(warning.relatedNodeId)?.title ?? '未知节点'}”存在祖先与后代关系；上下文不会重复展开，是否移除由你决定。
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            ) : null}
          </section>

          <section className="merge-section">
            <h3>将进入模型的内容</h3>
            {invalidSourceIds.length > 0 ? (
              <div className="merge-invalid-note" role="alert">
                请先移除 {invalidSourceIds.length} 个未完成来源，再查看上下文预览。
              </div>
            ) : orderedIds.length < 2 ? (
              <div className="merge-invalid-note" role="status">至少保留 2 个来源后才能生成合并预览。</div>
            ) : (
              <ContextPreviewPanel
                preview={preview}
                loading={previewQuery.isPending || previewQuery.isFetching}
                error={previewQuery.error}
                question={question}
                defaultOpen
              />
            )}
          </section>

          <section className="merge-section merge-compose-section">
            <h3>合并模型与问题</h3>
            <ModelSelector
              models={availableModels}
              value={model}
              onChange={(next) => {
                setModelTouched(true);
                setModel(next);
                resetDuplicateChoice();
              }}
              disabled={pending || modelsLoading}
              label="本次合并使用模型"
              id={`${questionId}-model`}
              emptyMessage={modelsLoading ? '正在加载可用模型…' : '当前账号没有可用模型。'}
            />
            <label className="merge-question-label" htmlFor={questionId}>问题（必填）</label>
            <textarea
              id={questionId}
              className="merge-question-input"
              value={question}
              rows={4}
              maxLength={QUESTION_MAX_LENGTH}
              placeholder="输入需要综合这些来源回答的问题…"
              onChange={(event) => {
                setQuestion(event.target.value);
                resetDuplicateChoice();
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
              disabled={pending}
            />

            {duplicateInfo ? (
              <div className="merge-duplicate-warning" role="status">
                <AlertTriangle size={16} aria-hidden="true" />
                <div>
                  <strong>已存在相同来源顺序和问题的合并节点</strong>
                  <p>“{duplicateInfo.existingNodeTitle}”已存在。请选择打开已有节点，或仍然新建。</p>
                  <div className="merge-duplicate-actions">
                    <button type="button" className="conversation-secondary-button" onClick={() => { onOpenNode(duplicateInfo.existingNodeId); onCancel(); }} disabled={pending}>
                      打开已有节点
                    </button>
                    <button type="button" className="conversation-primary-button" onClick={() => { setAllowDuplicate(true); setServerDuplicate(null); }} disabled={pending}>
                      仍然新建
                    </button>
                  </div>
                </div>
              </div>
            ) : allowDuplicate ? (
              <p className="merge-duplicate-confirmed">已选择仍然新建；提交后会创建新的合并节点。</p>
            ) : similarMerge ? (
              <p className="merge-similar-warning">
                相同来源已有合并节点“{similarMerge.existingNodeTitle}”，但问题不同，可以继续新建。
              </p>
            ) : null}

            {blockedReason ? <p className="merge-blocked-note" role="status">{blockedReason}</p> : null}
            {error ? <div className="conversation-alert conversation-alert-error" role="alert">{error}</div> : null}
          </section>
        </div>

        <footer className="merge-panel-foot">
          <button type="button" className="conversation-text-button" onClick={onCancel} disabled={pending}>取消</button>
          <button type="submit" className="conversation-primary-button" disabled={submitDisabled}>
            {pending ? <LoaderCircle className="conversation-spin" size={15} aria-hidden="true" /> : <GitMerge size={15} aria-hidden="true" />}
            {pending ? '正在提交…' : '合并并提问'}
          </button>
        </footer>
      </form>
    </div>
  );
}
