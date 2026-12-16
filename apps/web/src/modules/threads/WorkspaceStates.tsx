import { AlertCircle, LoaderCircle } from 'lucide-react';
import { threadErrorMessage } from './threads-api';

export function WorkspaceLoading({ label = '正在加载工作区…' }: { label?: string }) {
  return (
    <main className="workspace-state" role="status">
      <LoaderCircle className="workspace-spin" size={22} aria-hidden="true" />
      <span>{label}</span>
    </main>
  );
}

export function WorkspaceError({
  title,
  error,
  onRetry
}: {
  title: string;
  error: unknown;
  onRetry: () => void;
}) {
  return (
    <main className="workspace-state" role="alert">
      <AlertCircle size={24} aria-hidden="true" />
      <h1>{title}</h1>
      <p>{threadErrorMessage(error)}</p>
      <button type="button" className="workspace-secondary-button" onClick={onRetry}>
        重试
      </button>
    </main>
  );
}
