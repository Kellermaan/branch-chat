import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Download, FileJson, LoaderCircle, Upload } from 'lucide-react';
import { ApiError, triggerDownload } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { queryKeys } from '../../lib/query-keys';
import { exportApi, type BackupImportPreview, type BackupImportResult } from './export-api';
import './export.css';

const MAX_BACKUP_BYTES = 5 * 1024 * 1024;

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return '操作失败，请稍后重试。';
}

function readFileText(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('无法读取所选文件。'));
    reader.readAsText(file);
  });
}

function BackupPreviewBox({ preview }: { preview: BackupImportPreview }) {
  return (
    <div className="export-backup-preview" role="status">
      <h4>导入预览</h4>
      <dl className="export-backup-stats">
        <div><dt>导出时间</dt><dd>{formatDateTime(preview.exportedAt)}</dd></div>
        <div><dt>会话</dt><dd>{preview.threadCount}</dd></div>
        <div><dt>节点</dt><dd>{preview.nodeCount}</dd></div>
        <div><dt>合并节点</dt><dd>{preview.mergeNodeCount}</dd></div>
        <div><dt>来源关系</dt><dd>{preview.sourceLinkCount}</dd></div>
        <div><dt>个人模型元数据</dt><dd>{preview.personalModelCount}</dd></div>
      </dl>
      {preview.interruptedGeneratingNodeCount > 0 ? (
        <p className="export-backup-warning">
          <AlertTriangle size={15} aria-hidden="true" />
          文件中有 {preview.interruptedGeneratingNodeCount} 个生成中节点，导入后会保留为已中断状态，可在节点内重试。
        </p>
      ) : null}
      {preview.warnings.length > 0 ? (
        <ul className="export-backup-warnings">
          {preview.warnings.map((warning) => <li key={warning}>{warning}</li>)}
        </ul>
      ) : null}
      <p className="export-backup-note">
        个人模型密钥不会从备份恢复，导入后需要重新填写；系统模型和管理员授权关系保持不变。
      </p>
    </div>
  );
}

export interface AccountBackupPanelProps {
  online: boolean;
  onImported?: () => void | Promise<void>;
}

export function AccountBackupPanel({ online, onImported }: AccountBackupPanelProps) {
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [parsedBackup, setParsedBackup] = useState<unknown | null>(null);
  const [preview, setPreview] = useState<BackupImportPreview | null>(null);
  const [previewPending, setPreviewPending] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [importPending, setImportPending] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<BackupImportResult | null>(null);

  async function exportBackup() {
    if (!online) {
      return;
    }
    setExportError(null);
    setExportNotice(null);
    setExporting(true);
    try {
      const result = await exportApi.accountBackup();
      triggerDownload(result.filename, result.content, result.mimeType);
      setExportNotice('账号数据 JSON 备份已下载。');
    } catch (caught) {
      setExportError(errorMessage(caught));
    } finally {
      setExporting(false);
    }
  }

  function resetImport() {
    setFileName(null);
    setParsedBackup(null);
    setPreview(null);
    setPreviewError(null);
    setCurrentPassword('');
    setConfirmReplace(false);
    setImportError(null);
    setImportResult(null);
    if (inputRef.current) {
      inputRef.current.value = '';
    }
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    resetImport();
    if (!file) {
      return;
    }
    setFileName(file.name);
    if (file.size > MAX_BACKUP_BYTES) {
      setPreviewError('备份文件不能超过 5 MB。');
      return;
    }
    setPreviewPending(true);
    try {
      const text = await readFileText(file);
      let parsed: unknown;
      try {
        parsed = JSON.parse(text) as unknown;
      } catch {
        setPreviewError('文件不是有效的 JSON，请选择正确的账号备份文件。');
        return;
      }
      setParsedBackup(parsed);
      const nextPreview = await exportApi.previewBackup(parsed);
      setPreview(nextPreview);
    } catch (caught) {
      setPreviewError(errorMessage(caught));
    } finally {
      setPreviewPending(false);
    }
  }

  async function handleImport(event: FormEvent) {
    event.preventDefault();
    if (!parsedBackup || !preview || !online) {
      return;
    }
    setImportError(null);
    setImportResult(null);
    setImportPending(true);
    try {
      const result = await exportApi.importBackup({
        backup: parsedBackup,
        currentPassword,
        confirmReplace: true
      });
      setImportResult(result);
      setCurrentPassword('');
      setConfirmReplace(false);
      queryClient.removeQueries({
        predicate: (query) => query.queryKey[0] === 'threads' || query.queryKey[0] === 'context'
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.account.overview }),
        queryClient.invalidateQueries({ queryKey: queryKeys.models.personal }),
        queryClient.invalidateQueries({ queryKey: queryKeys.models.available }),
        queryClient.invalidateQueries({ queryKey: queryKeys.models.settings })
      ]);
      await onImported?.();
    } catch (caught) {
      setImportError(errorMessage(caught));
    } finally {
      setImportPending(false);
    }
  }

  return (
    <section className="export-backup-panel" aria-labelledby="account-backup-title">
      <div className="export-section-head">
        <div>
          <h3 id="account-backup-title">账号数据备份与恢复</h3>
          <p>JSON 备份包含会话、节点、关系、模型记录和设置；不包含任何模型密钥、管理员授权关系或登录凭据。</p>
        </div>
        <button
          type="button"
          className="export-primary-button"
          onClick={() => void exportBackup()}
          disabled={!online || exporting}
        >
          {exporting ? <LoaderCircle className="export-spin" size={15} aria-hidden="true" /> : <Download size={15} aria-hidden="true" />}
          {exporting ? '正在导出…' : '导出账号备份'}
        </button>
      </div>
      {!online ? (
        <div className="export-alert export-alert-warning" role="status">
          <AlertTriangle size={15} aria-hidden="true" /> 当前离线，恢复连接后才能导出或导入备份。
        </div>
      ) : null}
      {exportError ? <div className="export-alert export-alert-error" role="alert">{exportError}</div> : null}
      {exportNotice ? <div className="export-alert export-alert-success" role="status">{exportNotice}</div> : null}

      <div className="export-import-box">
        <div className="export-import-head">
          <div>
            <h4>导入并替换当前账号数据</h4>
            <p>先选择备份文件完成校验，再输入当前密码并确认替换。校验失败时不会修改现有数据。</p>
          </div>
          <label className="export-secondary-button export-file-button">
            <Upload size={15} aria-hidden="true" /> 选择备份文件
            <input
              ref={inputRef}
              type="file"
              accept=".json,application/json"
              onChange={(event) => void handleFileChange(event)}
              disabled={!online || previewPending || importPending}
            />
          </label>
        </div>
        {fileName ? (
          <p className="export-file-name"><FileJson size={15} aria-hidden="true" /> {fileName}</p>
        ) : null}
        {previewPending ? (
          <p className="export-loading" role="status">
            <LoaderCircle className="export-spin" size={14} aria-hidden="true" /> 正在校验备份文件…
          </p>
        ) : null}
        {previewError ? <div className="export-alert export-alert-error" role="alert">{previewError}</div> : null}
        {preview ? <BackupPreviewBox preview={preview} /> : null}
        {preview ? (
          <form className="export-import-form" onSubmit={handleImport}>
            <label className="export-field">
              <span>当前账号密码（重新验证身份）</span>
              <input
                type="password"
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
                autoComplete="current-password"
                disabled={importPending}
              />
            </label>
            <label className="export-checkbox">
              <input
                type="checkbox"
                checked={confirmReplace}
                onChange={(event) => setConfirmReplace(event.target.checked)}
                disabled={importPending}
              />
              <span>我确认用此备份替换当前账号的全部会话和个人模型配置元数据</span>
            </label>
            {importError ? <div className="export-alert export-alert-error" role="alert">{importError}</div> : null}
            {importResult ? (
              <div className="export-alert export-alert-success" role="status">
                <CheckCircle2 size={15} aria-hidden="true" />
                已恢复 {importResult.threadCount} 个会话、{importResult.nodeCount} 个节点和 {importResult.personalModelCount} 个个人模型元数据。个人模型密钥需要重新填写。
              </div>
            ) : null}
            <div className="export-import-actions">
              <button type="button" className="export-text-button" onClick={resetImport} disabled={importPending}>
                取消导入
              </button>
              <button
                type="submit"
                className="export-danger-button"
                disabled={!online || !currentPassword || !confirmReplace || importPending}
              >
                {importPending ? <LoaderCircle className="export-spin" size={15} aria-hidden="true" /> : <Upload size={15} aria-hidden="true" />}
                {importPending ? '正在替换数据…' : '确认替换当前账号数据'}
              </button>
            </div>
          </form>
        ) : null}
      </div>
    </section>
  );
}
