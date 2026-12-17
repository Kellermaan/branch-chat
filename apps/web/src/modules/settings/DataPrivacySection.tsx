import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Database,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  RefreshCw,
  ShieldAlert,
  Trash2
} from 'lucide-react';
import { ApiError } from '../../lib/api';
import { formatCost, formatNumber } from '../../lib/format';
import { queryKeys } from '../../lib/query-keys';
import { AccountBackupPanel } from '../export/AccountBackupPanel';
import { accountApi } from '../export/export-api';

const CLEAR_CONFIRMATION = '清空全部会话数据';

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return '操作失败，请稍后重试。';
}

export function DataPrivacySection({ online }: { online: boolean }) {
  const queryClient = useQueryClient();
  const overviewQuery = useQuery({ queryKey: queryKeys.account.overview, queryFn: accountApi.overview });
  const [currentPassword, setCurrentPassword] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);
  const [clearNotice, setClearNotice] = useState<string | null>(null);

  const clearMutation = useMutation({
    mutationFn: () => accountApi.clearData(currentPassword, confirmText),
    onSuccess: async (result) => {
      setCurrentPassword('');
      setConfirmText('');
      setAcknowledged(false);
      setClearError(null);
      setClearNotice(
        `已清空 ${result.deletedThreadCount} 个会话、${result.deletedNodeCount} 个节点和 ${result.deletedSourceCount} 条来源关系。个人模型与账号设置保持不变。`
      );
      queryClient.removeQueries({
        predicate: (query) => query.queryKey[0] === 'threads' || query.queryKey[0] === 'context'
      });
      await queryClient.invalidateQueries({ queryKey: queryKeys.account.overview });
    },
    onError: (caught) => {
      setClearNotice(null);
      setClearError(errorMessage(caught));
    }
  });

  function handleClear(event: FormEvent) {
    event.preventDefault();
    if (!online) {
      return;
    }
    setClearError(null);
    setClearNotice(null);
    clearMutation.mutate();
  }

  const overview = overviewQuery.data;
  const canClear = online && !clearMutation.isPending && Boolean(currentPassword) &&
    confirmText === CLEAR_CONFIRMATION && acknowledged;

  return (
    <section className="settings-section" id="data-privacy" aria-labelledby="data-privacy-title">
      <div className="settings-section-head">
        <div className="settings-section-heading">
          <span className="settings-section-icon" aria-hidden="true"><ShieldAlert size={18} /></span>
          <div>
            <h2 id="data-privacy-title">数据与隐私</h2>
            <p>了解云端数据边界、导出备份并管理账号中的会话数据。</p>
          </div>
        </div>
        <button
          type="button"
          className="settings-secondary-button"
          onClick={() => void queryClient.invalidateQueries({ queryKey: queryKeys.account.overview })}
        >
          <RefreshCw size={15} aria-hidden="true" /> 刷新概况
        </button>
      </div>

      <div className="settings-privacy-panel">
        <h3>隐私与数据边界</h3>
        <ul className="settings-privacy-list">
          <li>
            <Cloud size={17} aria-hidden="true" />
            <div>
              <strong>云端存储与账号隔离</strong>
              <p>会话、节点、模型记录和设置保存在部署方云端，并按账号隔离；其他普通用户无法访问。</p>
            </div>
          </li>
          <li>
            <Database size={17} aria-hidden="true" />
            <div>
              <strong>模型调用边界</strong>
              <p>发起生成、合并或总结时，所选上下文与问题会发送到该节点选择的模型服务；系统不会把未选中的兄弟分支发送给模型。</p>
            </div>
          </li>
          <li>
            <KeyRound size={17} aria-hidden="true" />
            <div>
              <strong>凭据来源</strong>
              <p>系统模型和管理员授权模型使用部署方保存的凭据；我的模型使用我保存的凭据。密钥均在服务端加密保存，只显示掩码。</p>
            </div>
          </li>
          <li>
            <LockKeyhole size={17} aria-hidden="true" />
            <div>
              <strong>加密与运维访问</strong>
              <p>当前版本不提供端到端加密；部署方为运行、备份和故障排查具备必要的服务端数据访问能力。</p>
            </div>
          </li>
          <li>
            <ShieldAlert size={17} aria-hidden="true" />
            <div>
              <strong>日志与追踪边界</strong>
              <p>当前版本不接入第三方广告或产品行为分析；服务端仅记录鉴权、审计、错误和计费所需元数据，默认不把完整提问、回答或密钥写入普通运行日志。</p>
            </div>
          </li>
        </ul>
      </div>

      <div className="settings-subsection">
        <div className="settings-subsection-head">
          <div>
            <h3>账号数据概况</h3>
            <p>当前账号在云端保存的数据摘要。</p>
          </div>
        </div>
        {overviewQuery.isPending ? (
          <p className="settings-loading" role="status">
            <LoaderCircle className="settings-spin" size={15} aria-hidden="true" /> 正在加载账号数据概况…
          </p>
        ) : null}
        {overviewQuery.isError ? (
          <div className="settings-alert settings-alert-error" role="alert">
            <AlertTriangle size={15} aria-hidden="true" /> {errorMessage(overviewQuery.error)}
            <button type="button" className="settings-inline-button" onClick={() => void overviewQuery.refetch()}>重试</button>
          </div>
        ) : null}
        {overview ? (
          <dl className="settings-overview-grid">
            <div><dt>会话</dt><dd>{formatNumber(overview.threadCount)}</dd></div>
            <div><dt>节点</dt><dd>{formatNumber(overview.nodeCount)}</dd></div>
            <div><dt>合并节点</dt><dd>{formatNumber(overview.mergeNodeCount)}</dd></div>
            <div><dt>生成中节点</dt><dd>{formatNumber(overview.activeGenerationCount)}</dd></div>
            <div><dt>我的模型</dt><dd>{formatNumber(overview.personalModelCount)}</dd></div>
            <div><dt>累计 tokens</dt><dd>{formatNumber(overview.totalTokens)}</dd></div>
            <div><dt>估算成本</dt><dd>{formatCost(overview.estimatedCost)}</dd></div>
          </dl>
        ) : null}
      </div>

      <div className="settings-reminder" role="note">
        <AlertTriangle size={16} aria-hidden="true" />
        <p>账号数据保存在云端，请定期导出备份。清空会话数据或删除账号均不可恢复，所有模型密钥都不会包含在备份文件中。</p>
      </div>

      <div className="settings-subsection">
        <AccountBackupPanel online={online} />
      </div>

      <div className="settings-subsection settings-danger-zone">
        <div>
          <h3>清空全部会话数据</h3>
          <p>删除当前账号的全部会话、节点和来源关系，但保留账号、个人模型配置和默认设置。此操作不可恢复。</p>
        </div>
        {!online ? (
          <div className="settings-alert settings-alert-warning" role="status">当前离线，恢复连接后才能清空数据。</div>
        ) : null}
        {clearError ? <div className="settings-alert settings-alert-error" role="alert">{clearError}</div> : null}
        {clearNotice ? (
          <div className="settings-alert settings-alert-success" role="status">
            <CheckCircle2 size={15} aria-hidden="true" /> {clearNotice}
          </div>
        ) : null}
        <form className="settings-form" onSubmit={handleClear}>
          <label className="settings-field">
            <span>当前账号密码</span>
            <input
              type="password"
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
              autoComplete="current-password"
            />
          </label>
          <label className="settings-field">
            <span>输入“{CLEAR_CONFIRMATION}”确认</span>
            <input
              value={confirmText}
              onChange={(event) => setConfirmText(event.target.value)}
              autoComplete="off"
            />
          </label>
          <label className="settings-checkbox">
            <input
              type="checkbox"
              checked={acknowledged}
              onChange={(event) => setAcknowledged(event.target.checked)}
            />
            <span>我确认清空后无法恢复，并已了解可先导出账号备份</span>
          </label>
          <div className="settings-form-actions">
            <button type="submit" className="settings-danger-button" disabled={!canClear}>
              {clearMutation.isPending ? <LoaderCircle className="settings-spin" size={15} aria-hidden="true" /> : <Trash2 size={15} aria-hidden="true" />}
              {clearMutation.isPending ? '正在清空…' : '确认清空全部会话数据'}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}
