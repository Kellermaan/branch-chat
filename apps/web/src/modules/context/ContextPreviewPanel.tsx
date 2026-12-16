import { useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, LoaderCircle } from 'lucide-react';
import type { ContextEntry, ContextPreview, NumberedContextNode } from '@branch-chat/shared';
import { ApiError } from '../../lib/api';
import { formatTokens } from '../../lib/format';
import './context.css';

const BUDGET_LABELS = {
  normal: '预算正常',
  warning: '上下文已较长',
  danger: '接近上限',
  blocked: '超过预算上限'
} as const;

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return '无法计算上下文预算，请稍后重试。';
}

function ContextEntryTree({
  entries,
  nodeMap
}: {
  entries: ContextEntry[];
  nodeMap: Map<string, NumberedContextNode>;
}) {
  if (entries.length === 0) {
    return <p className="context-empty-line">无内容</p>;
  }
  return (
    <ol className="context-entry-tree">
      {entries.map((entry, index) => {
        if (entry.kind === 'node') {
          const node = nodeMap.get(entry.nodeId);
          return (
            <li key={`${entry.nodeId}:${index}`} className="context-entry-node">
              <span className="context-entry-number">[{node?.number ?? '?'}]</span>
              <span>{node?.title ?? '未知节点'}</span>
            </li>
          );
        }
        const node = nodeMap.get(entry.nodeId);
        return (
          <li key={`${entry.nodeId}:${index}`} className="context-entry-merge">
            <div className="context-entry-merge-head">
              <span className="context-entry-number">[{node?.number ?? '?'}]</span>
              <strong>{node?.title ?? '合并节点'}</strong>
              <span>合并</span>
            </div>
            <div className="context-entry-merge-body">
              <div>
                <span className="context-mini-label">共同上下文</span>
                <ContextEntryTree entries={entry.common} nodeMap={nodeMap} />
              </div>
              {entry.sources.map((source) => (
                <div key={source.sourceNodeId}>
                  <span className="context-mini-label">来源：{nodeMap.get(source.sourceNodeId)?.title ?? source.sourceNodeId}</span>
                  <ContextEntryTree entries={source.entries} nodeMap={nodeMap} />
                </div>
              ))}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function BudgetMeter({ preview }: { preview: ContextPreview }) {
  const percent = Math.max(0, Math.round(preview.budgetRatio * 100));
  return (
    <div className={`context-budget context-budget-${preview.budgetStatus}`} role="status">
      <div className="context-budget-head">
        <strong>{BUDGET_LABELS[preview.budgetStatus]}</strong>
        <span>{percent}%</span>
      </div>
      <div className="context-budget-track" aria-hidden="true">
        <span style={{ width: `${Math.min(100, percent)}%` }} />
      </div>
      <p className="context-budget-meta">
        预计输入 {formatTokens(preview.estimatedInputTokens)} / 可用输入 {formatTokens(preview.availableInputTokens)}
      </p>
      <p className="context-budget-message">{preview.budgetMessage}</p>
      {preview.budgetStatus === 'blocked' ? (
        <p className="context-budget-suggestion">
          建议缩短路径、减少合并来源、从更早节点重新分叉，或切换更大窗口模型。
        </p>
      ) : null}
    </div>
  );
}

export function ContextPreviewPanel({
  preview,
  loading = false,
  error,
  question,
  defaultOpen = false,
  compact = false
}: {
  preview: ContextPreview | null | undefined;
  loading?: boolean;
  error?: unknown;
  question?: string;
  defaultOpen?: boolean;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);

  if (error) {
    return (
      <div className="context-preview-error" role="alert">
        <AlertTriangle size={15} aria-hidden="true" />
        <span>{errorMessage(error)}</span>
      </div>
    );
  }
  if (!preview) {
    return (
      <div className="context-preview-placeholder" role="status">
        {loading ? <LoaderCircle className="context-spin" size={15} aria-hidden="true" /> : null}
        <span>{loading ? '正在计算上下文预算…' : '选择模型后查看上下文预算。'}</span>
      </div>
    );
  }

  const nodeMap = new Map(preview.numberedNodes.map((node) => [node.nodeId, node]));
  const commonNodes = preview.commonNodeIds
    .map((id) => nodeMap.get(id))
    .filter((node): node is NumberedContextNode => Boolean(node));

  return (
    <section className={`context-preview ${compact ? 'context-preview-compact' : ''}`} aria-label="上下文预览">
      <button
        type="button"
        className="context-preview-toggle"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <span>上下文预览</span>
        {loading ? <LoaderCircle className="context-spin" size={14} aria-hidden="true" /> : null}
        {open ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
      </button>
      <div className={compact ? 'context-budget-wrap context-budget-wrap-compact' : 'context-budget-wrap'}>
        <BudgetMeter preview={preview} />
      </div>
      {open ? (
        <div className="context-preview-body">
          <div className="context-preview-section">
            <h4>共同上下文</h4>
            {commonNodes.length > 0 ? (
              <ol className="context-entry-tree">
                {commonNodes.map((node) => (
                  <li key={node.nodeId} className="context-entry-node">
                    <span className="context-entry-number">[{node.number}]</span>
                    <span>{node.title}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="context-empty-line">无共同上下文</p>
            )}
          </div>
          {preview.sourceGroups.length > 0 ? (
            <div className="context-preview-section">
              <h4>来源上下文（按阅读顺序）</h4>
              <div className="context-source-groups">
                {preview.sourceGroups.map((group, index) => (
                  <div className="context-source-group" key={group.sourceNodeId}>
                    <div className="context-source-head">
                      <strong>{index + 1}. {group.sourceTitle}</strong>
                      <span>新增 {group.addedNodeCount} 个节点</span>
                    </div>
                    <ContextEntryTree entries={group.entries} nodeMap={nodeMap} />
                  </div>
                ))}
              </div>
            </div>
          ) : null}
          {question !== undefined ? (
            <div className="context-preview-section">
              <h4>当前问题</h4>
              <p className="context-question">{question.trim() || '（尚未填写问题）'}</p>
            </div>
          ) : null}
          {preview.excludedSiblings.length > 0 ? (
            <div className="context-preview-section context-excluded-section">
              <h4>未发送的兄弟分支</h4>
              <ul className="context-excluded-list">
                {preview.excludedSiblings.map((sibling) => (
                  <li key={sibling.nodeId}>
                    <span>{sibling.title}</span>
                    <span>{sibling.descendantCount} 个后代 · 仅展示，不会发送</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <details className="context-prompt-details">
            <summary>查看完整发送文本</summary>
            <pre>{preview.promptText}</pre>
          </details>
        </div>
      ) : null}
    </section>
  );
}
