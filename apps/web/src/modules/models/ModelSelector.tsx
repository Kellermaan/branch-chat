import { useId } from 'react';
import {
  MODEL_SOURCE_LABELS,
  type AvailableModel,
  type ModelRef,
  type ModelSnapshot,
  type ModelSource
} from '@branch-chat/shared';
import { formatModelPrice, formatNumber } from '../../lib/format';
import { findAvailableModel, MODEL_SOURCE_ORDER } from './models-api';
import './models.css';

export function ModelSourceBadge({ source }: { source: ModelSource }) {
  return (
    <span className={`model-source-badge model-source-${source}`}>
      {MODEL_SOURCE_LABELS[source]}
    </span>
  );
}

function compactTokens(value: number): string {
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(value % 1_000_000 === 0 ? 0 : 1)}M`;
  }
  if (value >= 1_000) {
    return `${Math.round(value / 1_000)}K`;
  }
  return String(value);
}

export function ModelSnapshotSummary({ model }: { model: ModelSnapshot }) {
  return (
    <div className="model-snapshot-summary">
      <div className="model-snapshot-title">
        <strong>{model.name}</strong>
        <ModelSourceBadge source={model.source} />
      </div>
      <div className="model-snapshot-meta">
        <span>{model.providerModel}</span>
        <span>上下文 {formatNumber(model.contextWindow)}</span>
        <span>最大输出 {formatNumber(model.maxOutput)}</span>
      </div>
    </div>
  );
}

export function ModelSelector({
  models,
  value,
  onChange,
  disabled = false,
  label = '本次使用模型',
  id,
  compact = false,
  emptyMessage = '暂无可用模型，请先在设置中添加自有模型或联系管理员。'
}: {
  models: AvailableModel[];
  value: ModelRef | null;
  onChange: (value: ModelRef | null) => void;
  disabled?: boolean;
  label?: string;
  id?: string;
  compact?: boolean;
  emptyMessage?: string;
}) {
  const generatedId = useId();
  const selectId = id ?? generatedId;
  const selected = findAvailableModel(models, value);
  const missingSelection = Boolean(value && !selected);
  const valueKey = value ? `${value.source}:${value.id}` : '';

  if (models.length === 0) {
    return (
      <div className={`model-selector model-selector-empty ${compact ? 'model-selector-compact' : ''}`}>
        <span className="model-selector-label">{label}</span>
        <p>{emptyMessage}</p>
      </div>
    );
  }

  return (
    <div className={`model-selector ${compact ? 'model-selector-compact' : ''}`}>
      <label className="model-selector-label" htmlFor={selectId}>{label}</label>
      <select
        id={selectId}
        value={valueKey}
        onChange={(event) => {
          const next = models.find(
            (model) => `${model.source}:${model.modelId}` === event.target.value
          );
          onChange(next ? { id: next.modelId, source: next.source } : null);
        }}
        disabled={disabled}
        aria-describedby={missingSelection ? `${selectId}-missing` : undefined}
      >
        {!value ? <option value="">请选择模型</option> : null}
        {missingSelection ? <option value={valueKey}>当前已选模型（不可用）</option> : null}
        {MODEL_SOURCE_ORDER.map((source) => {
          const group = models.filter((model) => model.source === source);
          if (group.length === 0) {
            return null;
          }
          return (
            <optgroup key={source} label={MODEL_SOURCE_LABELS[source]}>
              {group.map((model) => (
                <option key={`${model.source}:${model.modelId}`} value={`${model.source}:${model.modelId}`}>
                  {model.name} · {model.providerModel} · {compactTokens(model.contextWindow)}
                </option>
              ))}
            </optgroup>
          );
        })}
      </select>
      {missingSelection ? (
        <p className="model-selector-warning" id={`${selectId}-missing`}>
          当前已选模型已停用或授权已撤销，请改选其他可用模型。
        </p>
      ) : null}
      {selected && !compact ? (
        <div className="model-selector-details">
          <div>
            <ModelSourceBadge source={selected.source} />
            <span>上下文 {formatNumber(selected.contextWindow)}</span>
            <span>最大输出 {formatNumber(selected.maxOutput)}</span>
          </div>
          <p>{formatModelPrice(selected)}</p>
          {selected.keyMask ? <p className="model-key-mask">服务端密钥：{selected.keyMask}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
