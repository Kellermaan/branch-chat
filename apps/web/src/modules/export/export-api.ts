import type {
  BudgetStatus,
  ExportResult,
  ModelRef,
  ModelSnapshot,
  SummaryResult
} from '@branch-chat/shared';
import { apiRequest } from '../../lib/api';

export type SummaryScope = 'context' | 'subtree';

export interface SummaryInput {
  nodeId: string;
  scope: SummaryScope;
  model: ModelRef;
}

export interface SummaryPreview {
  nodeId: string;
  scope: SummaryScope;
  nodeCount: number;
  model: ModelSnapshot;
  estimatedInputTokens: number;
  availableInputTokens: number;
  budgetRatio: number;
  budgetStatus: BudgetStatus;
  budgetMessage: string;
  maxCostEstimate: number | null;
}

export interface AccountDataOverview {
  threadCount: number;
  nodeCount: number;
  mergeNodeCount: number;
  activeGenerationCount: number;
  personalModelCount: number;
  totalTokens: number;
  estimatedCost: number;
}

export interface BackupImportPreview {
  version: 1;
  exportedAt: string;
  threadCount: number;
  nodeCount: number;
  mergeNodeCount: number;
  sourceLinkCount: number;
  personalModelCount: number;
  interruptedGeneratingNodeCount: number;
  settings: {
    defaultModel: ModelRef | null;
    lastModel: ModelRef | null;
  };
  warnings: string[];
}

export interface BackupImportResult extends BackupImportPreview {
  importedAt: string;
}

export interface ClearAccountDataResult {
  deletedThreadCount: number;
  deletedNodeCount: number;
  deletedSourceCount: number;
}

export interface DeleteAccountResult {
  deletedThreadCount: number;
  deletedNodeCount: number;
  deletedPersonalModelCount: number;
  deletedGrantCount: number;
}

export const exportApi = {
  exportContext: (threadId: string, nodeId: string) =>
    apiRequest<ExportResult>(
      `/api/threads/${encodeURIComponent(threadId)}/nodes/${encodeURIComponent(nodeId)}/export/context`
    ),
  exportSubtree: (threadId: string, nodeId: string) =>
    apiRequest<ExportResult>(
      `/api/threads/${encodeURIComponent(threadId)}/nodes/${encodeURIComponent(nodeId)}/export/subtree`
    ),
  summaryPreview: async (threadId: string, input: SummaryInput) =>
    (await apiRequest<{ preview: SummaryPreview }>(
      `/api/threads/${encodeURIComponent(threadId)}/summaries/preview`,
      { method: 'POST', body: input }
    )).preview,
  summarize: (threadId: string, input: SummaryInput) =>
    apiRequest<SummaryResult>(
      `/api/threads/${encodeURIComponent(threadId)}/summaries`,
      { method: 'POST', body: input }
    ),
  accountBackup: () => apiRequest<ExportResult>('/api/account/backup'),
  previewBackup: async (backup: unknown) =>
    (await apiRequest<{ preview: BackupImportPreview }>('/api/account/backup/preview', {
      method: 'POST',
      body: { backup }
    })).preview,
  importBackup: async (input: { backup: unknown; currentPassword: string; confirmReplace: true }) =>
    (await apiRequest<{ result: BackupImportResult }>('/api/account/backup/import', {
      method: 'POST',
      body: input
    })).result
};

export const accountApi = {
  overview: async () =>
    (await apiRequest<{ overview: AccountDataOverview }>('/api/account/overview')).overview,
  clearData: async (currentPassword: string, confirmText: string) =>
    (await apiRequest<{ result: ClearAccountDataResult }>('/api/account/clear-data', {
      method: 'POST',
      body: { currentPassword, confirmText }
    })).result,
  deleteAccount: async (currentPassword: string, confirmEmail: string) =>
    (await apiRequest<{ result: DeleteAccountResult }>('/api/account', {
      method: 'DELETE',
      body: { currentPassword, confirmEmail }
    })).result
};
