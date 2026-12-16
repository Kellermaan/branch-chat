import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Download,
  FileText,
  LoaderCircle,
  Sparkles
} from 'lucide-react';
import type { AvailableModel, ModelRef, NodeView, SummaryResult } from '@branch-chat/shared';
import { ApiError, triggerDownload } from '../../lib/api';
import { formatCost, formatTokens } from '../../lib/format';
import { queryKeys } from '../../lib/query-keys';
import { ModelSelector } from '../models/ModelSelector';
import { exportApi, type SummaryPreview, type SummaryScope } from './export-api';
import './export.css';

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return '操作失败，请稍后重试。';
}

function defaultSummaryModel(
  models: AvailableModel[],
  preferred: ModelRef | null,
  node: NodeView
): ModelRef | null {
  const isAvailable = (ref: ModelRef | null) =>
    Boolean(ref && models.some((model) => model.modelId === ref.id && model.source === ref.source));
  if (isAvailable(preferred)) {
    return preferred;
  }
  const nodeModel = { id: node.modelSnapshot.modelId, source: node.modelSnapshot.source };
  if (isAvailable(nodeModel)) {
    return nodeModel;
  }
  const first = models[0];
  return first ? { id: first.modelId, source: first.source } : null;
}

const BUDGET_LABELS = {
  normal: '预算正常',
  warning: '上下文已较长',
  danger: '接近上限',
  blocked: '超过预算上限'
} as const;

function SummaryPreviewBox({ preview }: { preview: SummaryPreview }) {
  const percent = Math.max(0, Math.round(preview.budgetRatio * 100));
  return (
    <div className={`export-summary-preview export-budget-${preview.budgetStatus}`} role="status">
      <div className="export-preview-grid">
        <div>
          <span>范围</span>
          <strong>{preview.scope === 'context' ? '当前上下文' : '当前子树'}</strong>
        </div>
        <div>
          <span>节点数</span>
          <strong>{preview.nodeCount}</strong>
        </div>
        <div>
          <span>模型</span>
          <strong>{preview.model.name}</strong>
        </div>
        <div>
          <span>预算</span>
          <strong>{BUDGET_LABELS[preview.budgetStatus]} · {percent}%</strong>
        </div>
      </div>
      <p className="export-preview-meta">
        预计输入 {formatTokens(preview.estimatedInputTokens)} / 可用输入 {formatTokens(preview.availableInputTokens)}
      </p>
      <p className="export-preview-message">{preview.budgetMessage}</p>
      <p className="export-preview-cost">
        调用前提示：将调用所选模型并可能产生费用。
        {preview.maxCostEstimate === null
          ? '该模型未配置价格，仅显示 token 用量。'
          : `本次最多估算 ${formatCost(preview.maxCostEstimate)}。`}
      </p>
    </div>
  );
}

export interface NodeExportPanelProps {
  threadId: string;
  node: NodeView;
  availableModels: AvailableModel[];
  preferredModel: ModelRef | null;
  online: boolean;
}

export function NodeExportPanel({
  threadId,
  node,
  availableModels,
  preferredModel,
  online
}: NodeExportPanelProps) {
  const [busy, setBusy] = useState<'context' | 'subtree' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [scope, setScope] = useState<SummaryScope>('context');
  const [summaryModel, setSummaryModel] = useState<ModelRef | null>(() =>
    defaultSummaryModel(availableModels, preferredModel, node)
  );
  const [summaryResult, setSummaryResult] = useState<SummaryResult | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [summaryPending, setSummaryPending] = useState(false);
  const isCompleted = node.status === 'completed';
  const summaryModelKey = summaryModel ? `${summaryModel.source}:${summaryModel.id}` : '';

  useEffect(() => {
    setBusy(null);
    setActionError(null);
    setNotice(null);
    setSummaryOpen(false);
    setScope('context');
    setSummaryModel(defaultSummaryModel(availableModels, preferredModel, node));
    setSummaryResult(null);
    setSummaryError(null);
    setSummaryPending(false);
  }, [node.id, preferredModel]);

  useEffect(() => {
    setSummaryResult(null);
    setSummaryError(null);
  }, [scope, summaryModelKey]);

  const previewQuery = useQuery({
    queryKey: queryKeys.export.summaryPreview(threadId, node.id, scope, summaryModelKey),
    queryFn: () => exportApi.summaryPreview(threadId, { nodeId: node.id, scope, model: summaryModel! }),
    enabled: Boolean(summaryOpen && isCompleted && summaryModel && online)
  });

  const summaryPreview = previewQuery.data;
  const canGenerate = Boolean(
    isCompleted &&
      online &&
      summaryModel &&
      summaryPreview &&
      summaryPreview.budgetStatus !== 'blocked' &&
      !summaryPending
  );

  async function downloadMarkdown(kind: 'context' | 'subtree') {
    if (!isCompleted || !online) {
      return;
    }
    setActionError(null);
    setNotice(null);
    setBusy(kind);
    try {
      const result = kind === 'context'
        ? await exportApi.exportContext(threadId, node.id)
        : await exportApi.exportSubtree(threadId, node.id);
      triggerDownload(result.filename, result.content, result.mimeType);
      setNotice(kind === 'context' ? '当前上下文 Markdown 已下载。' : '子树 Markdown 已下载。');
    } catch (caught) {
      setActionError(errorMessage(caught));
    } finally {
      setBusy(null);
    }
  }

  async function generateSummary() {
    if (!canGenerate || !summaryModel) {
      return;
    }
    setSummaryError(null);
    setSummaryPending(true);
    try {
      const result = await exportApi.summarize(threadId, {
        nodeId: node.id,
        scope,
        model: summaryModel
      });
      setSummaryResult(result);
    } catch (caught) {
      setSummaryError(errorMessage(caught));
    } finally {
      setSummaryPending(false);
    }
  }

  function downloadSummary() {
    if (!summaryResult) {
      return;
    }
    triggerDownload(summaryResult.filename, summaryResult.markdown, 'text/markdown; charset=utf-8');
    setNotice('模型总结 Markdown 已下载。');
  }

  return (
    <section className="node-inspector-section export-panel" aria-labelledby="node-export-title">
      <div className="export-panel-head">
        <h3 id="node-export-title">导出与总结</h3>
        <span className="export-panel-badge">仅已完成节点</span>
      </div>
      {!isCompleted ? (
        <p className="export-disabled-note" role="status">
          当前节点尚未完成，不能导出或生成总结。请等待完成，或在失败、停止、中断后重试。
        </p>
      ) : null}
      {!online ? (
        <div className="export-alert export-alert-warning" role="status">
          <AlertTriangle size={15} aria-hidden="true" /> 当前离线，恢复连接后才能导出或生成总结。
        </div>
      ) : null}
      {actionError ? <div className="export-alert export-alert-error" role="alert">{actionError}</div> : null}
      {notice ? <div className="export-alert export-alert-success" role="status">{notice}</div> : null}
      <div className="export-action-list">
        <button
          type="button"
          className="export-action-button"
          onClick={() => void downloadMarkdown('context')}
          disabled={!isCompleted || !online || busy !== null}
        >
          {busy === 'context' ? <LoaderCircle className="export-spin" size={15} aria-hidden="true" /> : <FileText size={15} aria-hidden="true" />}
          <span>
            <strong>导出当前上下文</strong>
            <small>保留共同上下文、来源分组与兄弟分支附录</small>
          </span>
          <Download size={15} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="export-action-button"
          onClick={() => void downloadMarkdown('subtree')}
          disabled={!isCompleted || !online || busy !== null}
        >
          {busy === 'subtree' ? <LoaderCircle className="export-spin" size={15} aria-hidden="true" /> : <FileText size={15} aria-hidden="true" />}
          <span>
            <strong>导出子树</strong>
            <small>导出全部后代，分叉分节并保留合并引用</small>
          </span>
          <Download size={15} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="export-action-button"
          onClick={() => setSummaryOpen((current) => !current)}
          disabled={!isCompleted || !online}
          aria-expanded={summaryOpen}
        >
          <Sparkles size={15} aria-hidden="true" />
          <span>
            <strong>生成模型总结</strong>
            <small>先预览范围与费用，再确认调用</small>
          </span>
          {summaryOpen ? <ChevronUp size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />}
        </button>
      </div>

      {summaryOpen ? (
        <div className="export-summary-panel">
          <div className="export-scope-switch" role="group" aria-label="总结范围">
            <button
              type="button"
              aria-pressed={scope === 'context'}
              onClick={() => setScope('context')}
            >
              当前上下文
            </button>
            <button
              type="button"
              aria-pressed={scope === 'subtree'}
              onClick={() => setScope('subtree')}
            >
              当前子树
            </button>
          </div>
          <ModelSelector
            models={availableModels}
            value={summaryModel}
            onChange={setSummaryModel}
            label="总结使用模型"
            id="summary-model-select"
            compact
            disabled={summaryPending}
            emptyMessage="当前没有可用模型，无法生成总结。"
          />
          {!summaryModel ? (
            <p className="export-disabled-note">请选择一个当前可用模型后再生成总结。</p>
          ) : null}
          {previewQuery.isPending && summaryModel ? (
            <p className="export-loading" role="status">
              <LoaderCircle className="export-spin" size={14} aria-hidden="true" /> 正在计算总结范围与预算…
            </p>
          ) : null}
          {previewQuery.isError ? (
            <div className="export-alert export-alert-error" role="alert">
              {errorMessage(previewQuery.error)}
            </div>
          ) : null}
          {summaryPreview ? <SummaryPreviewBox preview={summaryPreview} /> : null}
          {summaryPreview?.budgetStatus === 'blocked' ? (
            <p className="export-disabled-note">上下文超过所选模型的可用输入预算，请改选更大窗口模型或缩小范围。</p>
          ) : null}
          {summaryError ? <div className="export-alert export-alert-error" role="alert">{summaryError}</div> : null}
          <div className="export-summary-actions">
            <button
              type="button"
              className="export-primary-button"
              onClick={() => void generateSummary()}
              disabled={!canGenerate}
            >
              {summaryPending ? <LoaderCircle className="export-spin" size={15} aria-hidden="true" /> : <Sparkles size={15} aria-hidden="true" />}
              {summaryPending ? '正在生成总结…' : '确认生成总结'}
            </button>
          </div>
          <p className="export-disabled-note">总结仅用于导出辅助，不会写入画布，也不会创建新节点。</p>
        </div>
      ) : null}

      {summaryResult ? (
        <div className="export-summary-result" aria-label="模型总结预览">
          <div className="export-summary-result-head">
            <div>
              <h4>总结预览</h4>
              <p>未写入画布，可先检查内容再下载。</p>
            </div>
            <button type="button" className="export-secondary-button" onClick={downloadSummary}>
              <Download size={15} aria-hidden="true" /> 下载总结
            </button>
          </div>
          <p className="export-summary-usage">
            模型：{summaryResult.model.name} · 输入 {formatTokens(summaryResult.promptTokens ?? 0)} · 输出 {formatTokens(summaryResult.completionTokens ?? 0)} · {summaryResult.tokensEstimated ? '估算用量' : '服务返回实际用量'} · 成本 {formatCost(summaryResult.costEstimate)}
          </p>
          <pre className="export-summary-markdown">{summaryResult.markdown}</pre>
        </div>
      ) : null}
    </section>
  );
}
