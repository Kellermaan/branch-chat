import type { ModelSnapshot } from '@branch-chat/shared';

const numberFormatter = new Intl.NumberFormat('zh-CN');

export function formatNumber(value: number): string {
  return numberFormatter.format(value);
}

export function formatTokens(value: number): string {
  return `${formatNumber(value)} tokens`;
}

export function formatCost(value: number | null): string {
  if (value === null) {
    return '暂无估算';
  }
  return `¥${value.toFixed(value < 0.01 ? 6 : 4)}`;
}

export function formatModelPrice(model: Pick<ModelSnapshot, 'inputPricePer1M' | 'outputPricePer1M'>): string {
  if (model.inputPricePer1M === null && model.outputPricePer1M === null) {
    return '未配置价格';
  }
  const input = model.inputPricePer1M === null ? '未配置' : `¥${model.inputPricePer1M}`;
  const output = model.outputPricePer1M === null ? '未配置' : `¥${model.outputPricePer1M}`;
  return `输入 ${input} / 输出 ${output}（每 1M tokens）`;
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  }).format(date);
}

export function formatRelativeTime(iso: string, nowMs = Date.now()): string {
  const timestamp = Date.parse(iso);
  if (Number.isNaN(timestamp)) {
    return iso;
  }
  const diffSeconds = Math.max(0, Math.round((nowMs - timestamp) / 1000));
  if (diffSeconds < 60) {
    return '刚刚';
  }
  const minutes = Math.floor(diffSeconds / 60);
  if (minutes < 60) {
    return `${minutes} 分钟前`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours} 小时前`;
  }
  const days = Math.floor(hours / 24);
  if (days < 30) {
    return `${days} 天前`;
  }
  return formatDateTime(iso);
}

export function truncateText(text: string, maxLength: number): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  const characters = Array.from(normalized);
  if (characters.length <= maxLength) {
    return normalized;
  }
  return `${characters.slice(0, Math.max(1, maxLength - 1)).join('')}…`;
}
