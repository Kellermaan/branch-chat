import { useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, LoaderCircle, Trash2, X } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import type { ThreadSummary } from '@branch-chat/shared';
import { isConflictError } from '../../lib/api';
import { useOnlineStatus } from '../../lib/hooks';
import { queryKeys } from '../../lib/query-keys';
import { threadErrorMessage, threadsApi } from './threads-api';

function useDialogEscape(onClose: () => void) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);
}

export function RenameThreadDialog({
  thread,
  onCancel,
  onSaved
}: {
  thread: ThreadSummary;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(thread.title);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const online = useOnlineStatus();
  useDialogEscape(onCancel);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!online) {
      setError('当前处于离线状态，无法保存会话标题。');
      return;
    }
    const nextTitle = title.trim();
    if (!nextTitle) {
      setError('会话标题不能为空。');
      return;
    }
    setError(null);
    setPending(true);
    try {
      await threadsApi.rename(thread.id, { title: nextTitle, version: thread.version });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.threads.list }),
        queryClient.invalidateQueries({ queryKey: queryKeys.threads.detail(thread.id) })
      ]);
      onSaved();
    } catch (caught) {
      setError(threadErrorMessage(caught));
      if (isConflictError(caught)) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.threads.list });
        void queryClient.invalidateQueries({ queryKey: queryKeys.threads.detail(thread.id) });
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="thread-dialog-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onCancel();
    }}>
      <form className="thread-dialog" onSubmit={handleSubmit} role="dialog" aria-modal="true" aria-labelledby="rename-thread-title">
        <div className="thread-dialog-head">
          <h2 id="rename-thread-title">重命名会话</h2>
          <button type="button" className="thread-icon-button" onClick={onCancel} aria-label="关闭" title="关闭">
            <X size={17} aria-hidden="true" />
          </button>
        </div>
        {error ? <div className="thread-dialog-alert" role="alert"><AlertCircle size={15} aria-hidden="true" />{error}</div> : null}
        {!online ? (
          <p className="thread-dialog-warning" role="status">
            当前离线，无法保存会话标题。已输入内容会保留到重新连接。
          </p>
        ) : null}
        <label className="thread-field">
          <span>会话标题</span>
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={200}
            autoFocus
            required
          />
        </label>
        <div className="thread-dialog-actions">
          <button type="button" className="workspace-text-button" onClick={onCancel}>取消</button>
          <button type="submit" className="workspace-primary-button" disabled={pending || !title.trim() || !online}>
            {pending ? <LoaderCircle className="workspace-spin" size={15} aria-hidden="true" /> : null}
            {pending ? '正在保存…' : '保存标题'}
          </button>
        </div>
      </form>
    </div>
  );
}

export function DeleteThreadDialog({
  thread,
  onCancel,
  onDeleted
}: {
  thread: ThreadSummary;
  onCancel: () => void;
  onDeleted: (threadId: string) => void;
}) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const online = useOnlineStatus();
  useDialogEscape(onCancel);

  async function handleDelete() {
    if (!online) {
      setError('当前处于离线状态，无法删除会话。');
      return;
    }
    setError(null);
    setPending(true);
    try {
      await threadsApi.remove(thread.id, { version: thread.version, confirm: true });
      queryClient.removeQueries({ queryKey: queryKeys.threads.detail(thread.id) });
      queryClient.setQueryData<ThreadSummary[]>(queryKeys.threads.list, (current) =>
        current?.filter((item) => item.id !== thread.id)
      );
      await queryClient.invalidateQueries({ queryKey: queryKeys.threads.list });
      onDeleted(thread.id);
    } catch (caught) {
      setError(threadErrorMessage(caught));
      if (isConflictError(caught)) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.threads.list });
        void queryClient.invalidateQueries({ queryKey: queryKeys.threads.detail(thread.id) });
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="thread-dialog-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onCancel();
    }}>
      <div className="thread-dialog" role="dialog" aria-modal="true" aria-labelledby="delete-thread-title">
        <div className="thread-dialog-head">
          <h2 id="delete-thread-title">删除会话</h2>
          <button type="button" className="thread-icon-button" onClick={onCancel} aria-label="关闭" title="关闭">
            <X size={17} aria-hidden="true" />
          </button>
        </div>
        {error ? <div className="thread-dialog-alert" role="alert"><AlertCircle size={15} aria-hidden="true" />{error}</div> : null}
        <p>
          确定删除“{thread.title}”吗？该会话包含 <strong>{thread.nodeCount} 个节点</strong>，删除后全部节点和关系都会永久移除，且无法恢复。
        </p>
        {thread.generatingNodeId ? (
          <p className="thread-dialog-warning">当前会话正在生成。删除前会停止进行中的生成任务。</p>
        ) : null}
        {!online ? (
          <p className="thread-dialog-warning" role="status">当前离线，无法删除会话。</p>
        ) : null}
        <div className="thread-dialog-actions">
          <button type="button" className="workspace-text-button" onClick={onCancel}>取消</button>
          <button type="button" className="workspace-danger-button" onClick={() => void handleDelete()} disabled={pending || !online}>
            {pending ? <LoaderCircle className="workspace-spin" size={15} aria-hidden="true" /> : <Trash2 size={15} aria-hidden="true" />}
            {pending ? '正在删除…' : '确认删除会话'}
          </button>
        </div>
      </div>
    </div>
  );
}
