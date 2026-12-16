import type { BudgetStatus } from './types.js';

export const NODE_TITLE_MAX_LENGTH = 24;
export const THREAD_TITLE_MAX_LENGTH = 80;
export const QUESTION_MAX_LENGTH = 20000;
export const MIN_MERGE_SOURCES = 2;

function isCjkCodePoint(codePoint: number): boolean {
  return (
    (codePoint >= 0x3400 && codePoint <= 0x4dbf) ||
    (codePoint >= 0x4e00 && codePoint <= 0x9fff) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0x20000 && codePoint <= 0x2fa1f) ||
    (codePoint >= 0x3040 && codePoint <= 0x30ff) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7af)
  );
}

export function estimateTokens(text: string): number {
  let cjk = 0;
  let other = 0;
  for (const char of text) {
    const codePoint = char.codePointAt(0);
    if (codePoint === undefined) {
      continue;
    }
    if (isCjkCodePoint(codePoint)) {
      cjk += 1;
    } else if (!/\s/.test(char)) {
      other += 1;
    }
  }
  return cjk + Math.ceil(other / 4);
}

export function estimateMessagesTokens(messages: Array<{ content: string }>): number {
  return messages.reduce((sum, message) => sum + 4 + estimateTokens(message.content), 0);
}

export function computeBudget(
  estimatedInputTokens: number,
  contextWindow: number,
  maxOutput: number
): {
  availableInputTokens: number;
  budgetRatio: number;
  budgetStatus: BudgetStatus;
  budgetMessage: string;
} {
  const availableInputTokens = Math.max(0, contextWindow - maxOutput);
  const budgetRatio = availableInputTokens <= 0 ? 2 : estimatedInputTokens / availableInputTokens;
  const percent = Math.round(budgetRatio * 100);

  if (budgetRatio > 1) {
    return {
      availableInputTokens,
      budgetRatio,
      budgetStatus: 'blocked',
      budgetMessage: `上下文超过可用输入预算，请缩短路径、减少合并来源、从更早节点重新分叉，或切换更大窗口的模型。当前约 ${percent}%。`
    };
  }
  if (budgetRatio >= 0.9) {
    return {
      availableInputTokens,
      budgetRatio,
      budgetStatus: 'danger',
      budgetMessage: `上下文接近上限，预计占用可用输入的 ${percent}%。`
    };
  }
  if (budgetRatio >= 0.7) {
    return {
      availableInputTokens,
      budgetRatio,
      budgetStatus: 'warning',
      budgetMessage: `上下文已较长，预计占用可用输入的 ${percent}%，建议关注后续追问。`
    };
  }
  return {
    availableInputTokens,
    budgetRatio,
    budgetStatus: 'normal',
    budgetMessage: `上下文充足，预计占用可用输入的 ${percent}%。`
  };
}

export function truncateTitle(text: string, maxLength = NODE_TITLE_MAX_LENGTH): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  const characters = Array.from(normalized);
  if (characters.length <= maxLength) {
    return normalized;
  }
  if (maxLength <= 1) {
    return '…';
  }
  return `${characters.slice(0, maxLength - 1).join('')}…`;
}

export function sanitizeFilenamePart(text: string): string {
  const withoutControlCharacters = Array.from(text)
    .filter((character) => (character.codePointAt(0) ?? 0) >= 32)
    .join('');
  const sanitized = withoutControlCharacters
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  return sanitized || 'untitled';
}
