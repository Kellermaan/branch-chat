import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, LoaderCircle, RefreshCw, ScrollText } from 'lucide-react';
import { ApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { queryKeys } from '../../lib/query-keys';
import { adminApi, type AdminAuditLog as AuditLogEntry } from './admin-api';

const ACTION_LABELS: Record<string, string> = {
  'model.create': '创建模型',
  'model.update': '更新模型',
  'model.enable': '启用模型',
  'model.disable': '停用模型',
  'model.key.replace': '替换模型密钥',
  'model.grants.replace': '更新用户授权'
};

const SAFE_METADATA_KEYS = ['name', 'source', 'enabled', 'grantCount'] as const;

function messageFor(error: unknown): string {
  return error instanceof ApiError ? error.message : '操作失败，请稍后重试。';
}

function safeMetadata(log: AuditLogEntry): string[] {
  const values: string[] = [];
  for (const key of SAFE_METADATA_KEYS) {
    if (!(key in log.metadata)) {
      continue;
    }
    const value = log.metadata[key];
    if (key === 'name' && typeof value === 'string') {
      values.push(`模型：${value}`);
    } else if (key === 'source' && (value === 'system' || value === 'admin_granted')) {
      values.push(`来源：${value === 'system' ? '系统提供' : '管理员授权'}`);
    } else if (key === 'enabled' && typeof value === 'boolean') {
      values.push(value ? '状态：已启用' : '状态：已停用');
    } else if (key === 'grantCount' && typeof value === 'number') {
      values.push(`授权用户：${value} 位`);
    }
  }
  return values;
}

export function AdminAuditLog({ online }: { online: boolean }) {
  const logsQuery = useQuery({
    queryKey: queryKeys.admin.auditLogs,
    queryFn: () => adminApi.auditLogs(100)
  });
  const logs = logsQuery.data ?? [];

  return (
    <section className="admin-section" aria-labelledby="admin-audit-title">
      <div className="admin-section-head">
        <div>
          <h2 id="admin-audit-title">操作审计</h2>
          <p>记录管理员对模型配置和授权的必要元数据，不展示用户会话正文、个人模型配置或任何密钥。</p>
        </div>
        <button
          type="button"
          className="admin-secondary-button"
          onClick={() => void logsQuery.refetch()}
          disabled={!online || logsQuery.isFetching}
        >
          <RefreshCw size={15} aria-hidden="true" /> 刷新
        </button>
      </div>

      {!online ? (
        <div className="admin-alert admin-alert-warning" role="status">
          <AlertTriangle size={15} aria-hidden="true" /> 当前离线，无法刷新审计记录。
        </div>
      ) : null}
      {logsQuery.isPending ? (
        <p className="admin-loading" role="status">
          <LoaderCircle className="admin-spin" size={15} aria-hidden="true" /> 正在加载审计记录…
        </p>
      ) : null}
      {logsQuery.isError ? (
        <div className="admin-alert admin-alert-error" role="alert">
          <AlertTriangle size={15} aria-hidden="true" />
          <span>{messageFor(logsQuery.error)}</span>
          <button type="button" className="admin-inline-button" onClick={() => void logsQuery.refetch()}>重试</button>
        </div>
      ) : null}
      {!logsQuery.isPending && !logsQuery.isError && logs.length === 0 ? (
        <div className="admin-empty">
          <ScrollText size={24} aria-hidden="true" />
          <p>暂无管理员操作记录。</p>
        </div>
      ) : null}

      {logs.length > 0 ? (
        <ol className="admin-audit-list">
          {logs.map((log) => {
            const metadata = safeMetadata(log);
            return (
              <li className="admin-audit-row" key={log.id}>
                <div className="admin-audit-main">
                  <div className="admin-audit-title">
                    <strong>{ACTION_LABELS[log.action] ?? log.action}</strong>
                    <span>{formatDateTime(log.createdAt)}</span>
                  </div>
                  <div className="admin-audit-meta">
                    <span>操作者 {log.actorUserId ?? '系统'}</span>
                    <span>目标 {log.targetType}{log.targetId ? `：${log.targetId}` : ''}</span>
                    {metadata.map((entry) => <span key={entry}>{entry}</span>)}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      ) : null}
    </section>
  );
}
