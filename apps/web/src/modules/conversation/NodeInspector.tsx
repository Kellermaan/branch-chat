import { useEffect, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Check,
  CircleStop,
  Copy,
  GitMerge,
  LoaderCircle,
  MessageSquarePlus,
  Pencil,
  RefreshCw,
  RotateCcw,
  Trash2,
  X
} from 'lucide-react';
import {
  NODE_STATUS_LABELS,
  NODE_TITLE_MAX_LENGTH,
  type AvailableModel,
  type ModelRef,
  type NodeView,
  type ThreadDetail
} from '@branch-chat/shared';
import { ApiError, isConflictError } from '../../lib/api';
import { formatCost, formatDateTime, formatModelPrice, formatTokens } from '../../lib/format';
import { queryKeys } from '../../lib/query-keys';
import { ModelSelector, ModelSnapshotSummary } from '../models/ModelSelector';
import { findAvailableModel } from '../models/models-api';
import { NodeExportPanel } from '../export/NodeExportPanel';
import { conversationApi, type DeleteNodePreview } from './conversation-api';
import { MarkdownAnswer } from './MarkdownAnswer';
import './conversation.css';

export interface NodeInspectorProps {
  threadId: string;
  node: NodeView;
  availableModels: AvailableModel[];
  preferredModel?: ModelRef | null;
  generating: boolean;
  online: boolean;
  onClose: () => void;
  onContinue: (nodeId: string) => void;
  onOpenNode: (nodeId: string) => void;
  onRefresh: () => Promise<unknown>;
  onDeleted: (nodeId: string) => void;
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return '操作失败，请稍后重试。';
}

function ConflictNotice({ onRefresh }: { onRefresh: () => Promise<unknown> }) {
  return (
    <div className="conversation-conflict" role="alert">
      <AlertTriangle size={15} aria-hidden="true" />
      <span>该节点已在其他设备更新，请刷新后重试。</span>
      <button type="button" onClick={() => void onRefresh()}>
        <RefreshCw size={13} aria-hidden="true" /> 刷新会话
      </button>
    </div>
  );
}

function DeleteNodeDialog({
  node,
  preview,
  error,
  pending,
  conflict,
  online,
  onCancel,
  onConfirm,
  onRefresh
}: {
  node: NodeView;
  preview: DeleteNodePreview;
  error: string | null;
  pending: boolean;
  conflict: boolean;
  online: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  onRefresh: () => Promise<unknown>;
}) {
  return (
    <div
      className="conversation-dialog-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !pending) {
          onCancel();
        }
      }}
    >
      <div
        className="conversation-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-node-title"
      >
        <div className="conversation-dialog-head">
          <h3 id="delete-node-title">删除节点</h3>
          <button type="button" className="conversation-icon-button" onClick={onCancel} aria-label="关闭" title="关闭">
            <X size={17} aria-hidden="true" />
          </button>
        </div>
        <p className="conversation-dialog-lead">确认删除“{preview.title}”？</p>
        {preview.descendantCount > 0 ? (
          <p className="conversation-dialog-warning">
            将一并删除 {preview.descendantCount} 个后代节点，共 {preview.nodeCount} 个节点。
          </p>
        ) : null}
        {preview.nodes.length > 0 ? (
          <ul className="conversation-delete-list" aria-label="删除范围">
            {preview.nodes.map((item) => (
              <li key={item.id}>
                <span className="conversation-delete-kind">{item.kind === 'merge' ? '合并' : '对话'}</span>
                <span className="conversation-delete-title">{item.title}</span>
                <span className={`conversation-delete-status conversation-status-${item.status}`}>
                  {NODE_STATUS_LABELS[item.status]}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {preview.includesLongAnswer ? (
          <p className="conversation-dialog-note">该节点包含较长回答内容，删除后不可恢复。</p>
        ) : null}
        <p className="conversation-dialog-note">删除后节点、子树和相连关系会一并移除，当前版本不提供撤销。</p>
        {!online ? (
          <div className="conversation-alert conversation-alert-warning" role="status">
            <AlertTriangle size={15} aria-hidden="true" /> 当前离线，无法删除节点。
          </div>
        ) : null}
        {conflict ? <ConflictNotice onRefresh={onRefresh} /> : null}
        {error && !conflict ? <div className="conversation-alert conversation-alert-error" role="alert">{error}</div> : null}
        <div className="conversation-dialog-actions">
          <button type="button" className="conversation-text-button" onClick={onCancel} disabled={pending}>
            取消
          </button>
          <button
            type="button"
            className="conversation-danger-button"
            onClick={onConfirm}
            disabled={pending || !online}
            aria-label={`确认删除节点 ${node.title}`}
          >
            {pending ? <LoaderCircle className="conversation-spin" size={15} aria-hidden="true" /> : <Trash2 size={15} aria-hidden="true" />}
            {pending ? '正在删除…' : '确认删除'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function NodeInspector({
  threadId,
  node,
  availableModels,
  preferredModel = null,
  generating,
  online,
  onClose,
  onContinue,
  onOpenNode,
  onRefresh,
  onDeleted
}: NodeInspectorProps) {
  const queryClient = useQueryClient();
  const [renaming, setRenaming] = useState(false);
  const [titleDraft, setTitleDraft] = useState(node.title);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [renameConflict, setRenameConflict] = useState(false);
  const [renamePending, setRenamePending] = useState(false);
  const [retryOpen, setRetryOpen] = useState(false);
  const [retryModel, setRetryModel] = useState<ModelRef | null>(null);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [retryConflict, setRetryConflict] = useState(false);
  const [retryPending, setRetryPending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [deletePreview, setDeletePreview] = useState<DeleteNodePreview | null>(null);
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteConflict, setDeleteConflict] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setRenaming(false);
    setTitleDraft(node.title);
    setRenameError(null);
    setRenameConflict(false);
    setRetryOpen(false);
    setRetryModel(null);
    setRetryError(null);
    setRetryConflict(false);
    setStopping(false);
    setActionError(null);
    setDeletePreview(null);
    setDeleteError(null);
    setDeleteConflict(false);
    setCopied(false);
  }, [node.id]);

  useEffect(() => {
    if (!renaming) {
      setTitleDraft(node.title);
    }
  }, [node.title, renaming]);

  function replaceNode(updated: NodeView) {
    queryClient.setQueryData<ThreadDetail>(queryKeys.threads.detail(threadId), (current) =>
      current
        ? { ...current, nodes: current.nodes.map((item) => (item.id === updated.id ? updated : item)) }
        : current
    );
    void queryClient.invalidateQueries({ queryKey: queryKeys.threads.list });
    void queryClient.invalidateQueries({ queryKey: ['context'] });
  }

  async function handleRename(event: FormEvent) {
    event.preventDefault();
    if (!online) {
      setRenameError('当前处于离线状态，无法保存节点修改。');
      return;
    }
    const trimmed = titleDraft.trim();
    if (!trimmed) {
      setRenameError('节点标题不能为空。');
      return;
    }
    if (Array.from(trimmed).length > NODE_TITLE_MAX_LENGTH) {
      setRenameError(`节点标题不能超过 ${NODE_TITLE_MAX_LENGTH} 个字符。`);
      return;
    }
    setRenameError(null);
    setRenameConflict(false);
    setRenamePending(true);
    try {
      const updated = await conversationApi.rename(threadId, node.id, {
        title: trimmed,
        version: node.version
      });
      replaceNode(updated);
      setRenaming(false);
    } catch (caught) {
      if (isConflictError(caught)) {
        setRenameConflict(true);
      } else {
        setRenameError(errorMessage(caught));
      }
    } finally {
      setRenamePending(false);
    }
  }

  async function handleStop() {
    if (!online) {
      setActionError('当前处于离线状态，无法停止生成。');
      return;
    }
    setActionError(null);
    setStopping(true);
    try {
      const result = await conversationApi.stop(threadId, node.id);
      replaceNode(result.node);
    } catch (caught) {
      setActionError(errorMessage(caught));
    } finally {
      setStopping(false);
    }
  }

  function openRetry() {
    const original = { id: node.modelSnapshot.modelId, source: node.modelSnapshot.source };
    setRetryModel(findAvailableModel(availableModels, original) ? original : null);
    setRetryError(null);
    setRetryConflict(false);
    setRetryOpen(true);
  }

  async function handleRetry() {
    if (!online) {
      setRetryError('当前处于离线状态，无法重试。');
      return;
    }
    if (!retryModel) {
      setRetryError('请先选择当前可用的模型。');
      return;
    }
    setRetryError(null);
    setRetryConflict(false);
    setRetryPending(true);
    try {
      const result = await conversationApi.retry(threadId, node.id, {
        model: retryModel,
        version: node.version
      });
      replaceNode(result.node);
      setRetryOpen(false);
    } catch (caught) {
      if (isConflictError(caught)) {
        setRetryConflict(true);
      } else {
        setRetryError(errorMessage(caught));
      }
    } finally {
      setRetryPending(false);
    }
  }

  async function openDeletePreview() {
    setActionError(null);
    setDeleteError(null);
    setDeleteConflict(false);
    try {
      const preview = await conversationApi.deletePreview(threadId, node.id);
      setDeletePreview(preview);
    } catch (caught) {
      if (isConflictError(caught)) {
        setDeleteConflict(true);
        setDeleteError('该节点已在其他设备更新，请刷新后重试。');
      } else {
        setActionError(errorMessage(caught));
      }
    }
  }

  async function handleDelete() {
    if (!deletePreview) {
      return;
    }
    if (!online) {
      setDeleteError('当前处于离线状态，无法删除节点。');
      return;
    }
    setDeleteError(null);
    setDeleteConflict(false);
    setDeletePending(true);
    try {
      await conversationApi.remove(threadId, node.id, {
        version: node.version,
        ...(deletePreview.descendantCount > 0 ? { confirmSubtree: true } : {})
      });
      setDeletePreview(null);
      onDeleted(node.id);
    } catch (caught) {
      if (isConflictError(caught)) {
        setDeleteConflict(true);
      } else {
        setDeleteError(errorMessage(caught));
      }
    } finally {
      setDeletePending(false);
    }
  }

  async function copyAnswer() {
    if (!navigator.clipboard) {
      return;
    }
    try {
      await navigator.clipboard.writeText(node.answer);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard access can be denied by the browser; the answer remains selectable.
    }
  }

  const isGenerating = node.status === 'generating';
  const isCompleted = node.status === 'completed';
  const retryable = node.status === 'stopped' || node.status === 'failed' || node.status === 'interrupted';
  const hasPartialAnswer = node.answer.trim().length > 0;
  const originalModelRef: ModelRef = { id: node.modelSnapshot.modelId, source: node.modelSnapshot.source };
  const originalModelAvailable = Boolean(findAvailableModel(availableModels, originalModelRef));

  return (
    <aside className="node-inspector" aria-label="节点检查器">
      <header className="node-inspector-head">
        <div className="node-inspector-kind">
          {node.kind === 'merge' ? <GitMerge size={15} aria-hidden="true" /> : <MessageSquarePlus size={15} aria-hidden="true" />}
          <span>{node.kind === 'merge' ? '合并节点' : '对话节点'}</span>
          <span className={`conversation-status conversation-status-${node.status}`}>
            {isGenerating ? <LoaderCircle className="conversation-spin" size={13} aria-hidden="true" /> : null}
            {NODE_STATUS_LABELS[node.status]}
          </span>
        </div>
        <button type="button" className="conversation-icon-button" onClick={onClose} aria-label="关闭节点检查器" title="关闭">
          <X size={17} aria-hidden="true" />
        </button>
      </header>

      <div className="node-inspector-body">
        {!online ? (
          <div className="conversation-alert conversation-alert-warning" role="status">
            <AlertTriangle size={15} aria-hidden="true" />
            当前离线，无法修改、停止、重试或删除节点。已输入内容会保留到重新连接。
          </div>
        ) : null}
        {renaming ? (
          <form className="node-rename-form" onSubmit={handleRename}>
            <label htmlFor="node-rename-input">节点标题</label>
            <div className="node-rename-row">
              <input
                id="node-rename-input"
                value={titleDraft}
                maxLength={NODE_TITLE_MAX_LENGTH}
                autoFocus
                onChange={(event) => setTitleDraft(event.target.value)}
                disabled={renamePending}
              />
              <button type="submit" className="conversation-primary-button" disabled={renamePending || !online}>
                {renamePending ? '保存中…' : '保存'}
              </button>
              <button type="button" className="conversation-text-button" onClick={() => setRenaming(false)} disabled={renamePending}>
                取消
              </button>
            </div>
            <span className="node-rename-count">{Array.from(titleDraft).length}/{NODE_TITLE_MAX_LENGTH}</span>
            {renameConflict ? <ConflictNotice onRefresh={onRefresh} /> : null}
            {renameError ? <div className="conversation-alert conversation-alert-error" role="alert">{renameError}</div> : null}
          </form>
        ) : (
          <div className="node-inspector-title-row">
            <h2 className="node-inspector-title">{node.title}</h2>
            <button
              type="button"
              className="conversation-icon-button"
              onClick={() => {
                setTitleDraft(node.title);
                setRenameError(null);
                setRenameConflict(false);
                setRenaming(true);
              }}
              disabled={!online}
              title={!online ? '当前离线，无法重命名节点' : '重命名节点'}
              aria-label="重命名节点"
            >
              <Pencil size={15} aria-hidden="true" />
            </button>
          </div>
        )}

        {actionError ? <div className="conversation-alert conversation-alert-error" role="alert">{actionError}</div> : null}

        <section className="node-inspector-section">
          <h3>问题</h3>
          <p className="node-inspector-question">{node.question}</p>
        </section>

        <section className="node-inspector-section">
          <div className="node-inspector-section-head">
            <h3>回答</h3>
            {hasPartialAnswer ? (
              <button type="button" className="conversation-inline-button" onClick={() => void copyAnswer()}>
                {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                {copied ? '已复制' : '复制 Markdown'}
              </button>
            ) : null}
          </div>
          {isGenerating ? (
            <p className="node-inspector-status-line" role="status">
              <LoaderCircle className="conversation-spin" size={14} aria-hidden="true" /> 正在生成，回答会实时更新…
            </p>
          ) : null}
          {node.status === 'failed' && node.errorMessage ? (
            <div className="conversation-alert conversation-alert-error" role="alert">
              <AlertTriangle size={15} aria-hidden="true" /> {node.errorMessage}
            </div>
          ) : null}
          {node.status === 'stopped' ? (
            <p className="node-inspector-status-line">生成已停止，已保留已接收内容；该节点不能作为父节点或合并来源。</p>
          ) : null}
          {node.status === 'interrupted' ? (
            <p className="node-inspector-status-line">服务异常导致生成中断，已保留部分内容，可在原节点重试。</p>
          ) : null}
          <MarkdownAnswer
            content={node.answer}
            placeholder={
              isGenerating
                ? '正在等待模型返回内容…'
                : retryable
                  ? '尚未收到回答内容，可重试。'
                  : '暂无回答内容。'
            }
          />
        </section>

        {isGenerating ? (
          <div className="node-inspector-actions">
            <button type="button" className="conversation-secondary-button" onClick={() => void handleStop()} disabled={stopping || !online}>
              {stopping ? <LoaderCircle className="conversation-spin" size={15} aria-hidden="true" /> : <CircleStop size={15} aria-hidden="true" />}
              {stopping ? '正在停止…' : '停止生成'}
            </button>
          </div>
        ) : null}

        {isCompleted ? (
          <div className="node-inspector-actions">
            <button
              type="button"
              className="conversation-primary-button"
              onClick={() => onContinue(node.id)}
              disabled={generating}
              title={generating ? '当前会话正在生成，请等待完成或停止后再继续提问。' : '从该节点继续提问'}
            >
              <MessageSquarePlus size={15} aria-hidden="true" /> 继续提问
            </button>
          </div>
        ) : null}

        {retryable ? (
          <div className="node-inspector-retry">
            {!retryOpen ? (
              <button type="button" className="conversation-secondary-button" onClick={openRetry} disabled={generating}>
                <RotateCcw size={15} aria-hidden="true" /> 重试
              </button>
            ) : (
              <div className="node-retry-panel">
                <p className="node-retry-note">重试会重新调用模型，并在当前节点内重新生成回答，不会新增节点。</p>
                {!originalModelAvailable ? (
                  <p className="node-retry-warning">原模型当前不可用，请改选当前可用模型。</p>
                ) : null}
                <ModelSelector
                  models={availableModels}
                  value={retryModel}
                  onChange={setRetryModel}
                  label="重试模型"
                  id="node-retry-model"
                  compact
                  emptyMessage="当前账号没有可用模型，无法重试。请先在设置中添加自有模型或联系管理员。"
                />
                {retryConflict ? <ConflictNotice onRefresh={onRefresh} /> : null}
                {retryError ? <div className="conversation-alert conversation-alert-error" role="alert">{retryError}</div> : null}
                <div className="node-retry-actions">
                  <button type="button" className="conversation-text-button" onClick={() => setRetryOpen(false)} disabled={retryPending}>
                    取消
                  </button>
                  <button
                    type="button"
                    className="conversation-primary-button"
                    onClick={() => void handleRetry()}
                    disabled={retryPending || generating || !online || !retryModel}
                  >
                    {retryPending ? <LoaderCircle className="conversation-spin" size={15} aria-hidden="true" /> : null}
                    {retryPending ? '正在重试…' : '确认重试'}
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : null}

        <NodeExportPanel
          threadId={threadId}
          node={node}
          availableModels={availableModels}
          preferredModel={preferredModel}
          online={online}
        />

        {node.sources.length > 0 ? (
          <section className="node-inspector-section">
            <h3>合并来源（按顺序）</h3>
            <ol className="node-source-list">
              {[...node.sources]
                .sort((left, right) => left.position - right.position)
                .map((source) => (
                  <li key={source.nodeId}>
                    <span className="node-source-order">{source.position + 1}</span>
                    <button type="button" className="node-source-link" onClick={() => onOpenNode(source.nodeId)}>
                      {source.title}
                    </button>
                    <span className={`conversation-status conversation-status-${source.status}`}>
                      {NODE_STATUS_LABELS[source.status]}
                    </span>
                  </li>
                ))}
            </ol>
          </section>
        ) : null}

        <section className="node-inspector-section">
          <h3>模型快照</h3>
          <ModelSnapshotSummary model={node.modelSnapshot} />
          <p className="node-inspector-price">{formatModelPrice(node.modelSnapshot)}</p>
        </section>

        <section className="node-inspector-section">
          <h3>用量与成本</h3>
          <dl className="node-usage-grid">
            <div>
              <dt>输入 token</dt>
              <dd>{node.promptTokens === null ? '未记录' : formatTokens(node.promptTokens)}</dd>
            </div>
            <div>
              <dt>输出 token</dt>
              <dd>{node.completionTokens === null ? '未记录' : formatTokens(node.completionTokens)}</dd>
            </div>
            <div>
              <dt>成本</dt>
              <dd>{formatCost(node.costEstimate)}</dd>
            </div>
          </dl>
          <p className="node-usage-source">
            {node.tokensEstimated
              ? 'token 用量为估算值（模型服务未返回实际用量）。'
              : 'token 用量来自模型服务返回的实际值。'}
          </p>
          <p className="node-usage-source">实际账单以模型服务商为准。</p>
        </section>

        <section className="node-inspector-section node-inspector-meta">
          <span>创建于 {formatDateTime(node.createdAt)}</span>
          {node.completedAt ? <span>完成于 {formatDateTime(node.completedAt)}</span> : null}
        </section>
      </div>

      <footer className="node-inspector-foot">
        <button
          type="button"
          className="conversation-danger-outline-button"
          onClick={() => void openDeletePreview()}
          disabled={isGenerating || !online}
          title={!online ? '当前离线，无法删除节点' : isGenerating ? '请先停止生成再删除' : '删除节点'}
        >
          <Trash2 size={15} aria-hidden="true" /> 删除节点
        </button>
        {isGenerating ? <span className="node-inspector-foot-note">生成中的节点需先停止才能删除。</span> : null}
      </footer>

      {deletePreview ? (
        <DeleteNodeDialog
          node={node}
          preview={deletePreview}
          error={deleteError}
          pending={deletePending}
          conflict={deleteConflict}
          online={online}
          onCancel={() => {
            setDeletePreview(null);
            setDeleteError(null);
            setDeleteConflict(false);
          }}
          onConfirm={() => void handleDelete()}
          onRefresh={onRefresh}
        />
      ) : null}
    </aside>
  );
}
