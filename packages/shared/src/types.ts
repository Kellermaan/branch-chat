export type UserRole = 'user' | 'admin';
export type ModelSource = 'system' | 'admin_granted' | 'user';
export type NodeStatus = 'generating' | 'completed' | 'stopped' | 'failed' | 'interrupted';
export type NodeKind = 'message' | 'merge';
export type BudgetStatus = 'normal' | 'warning' | 'danger' | 'blocked';

export const MODEL_SOURCE_LABELS: Record<ModelSource, string> = {
  system: '系统提供',
  admin_granted: '管理员授权',
  user: '我的模型'
};

export const NODE_STATUS_LABELS: Record<NodeStatus, string> = {
  generating: '生成中',
  completed: '已完成',
  stopped: '已停止',
  failed: '生成失败',
  interrupted: '已中断'
};

export interface UserSummary {
  id: string;
  email: string;
  role: UserRole;
  emailVerified: boolean;
  createdAt: string;
  version: number;
}

export interface ModelRef {
  id: string;
  source: ModelSource;
}

export interface ModelSnapshot {
  modelId: string;
  source: ModelSource;
  name: string;
  providerModel: string;
  contextWindow: number;
  maxOutput: number;
  inputPricePer1M: number | null;
  outputPricePer1M: number | null;
}

export interface AvailableModel extends ModelSnapshot {
  keyMask: string | null;
  hasKey: boolean;
  baseUrl?: string;
  enabled: boolean;
  version?: number;
}

export interface UserModelConfigView extends AvailableModel {
  source: 'user';
  baseUrl: string;
  version: number;
}

export interface UserSettingsView {
  defaultModel: ModelRef | null;
  lastModel: ModelRef | null;
}

export interface AdminModelView extends AvailableModel {
  source: 'system' | 'admin_granted';
  baseUrl: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  grants: Array<{ userId: string; email: string; grantedAt: string }>;
}

export interface NodeSourceRef {
  nodeId: string;
  title: string;
  position: number;
  status: NodeStatus;
}

export interface NodeView {
  id: string;
  threadId: string;
  parentId: string | null;
  kind: NodeKind;
  title: string;
  question: string;
  answer: string;
  status: NodeStatus;
  modelSnapshot: ModelSnapshot;
  promptTokens: number | null;
  completionTokens: number | null;
  tokensEstimated: boolean;
  costEstimate: number | null;
  errorMessage: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  completedAt: string | null;
  sources: NodeSourceRef[];
}

export interface ThreadSummary {
  id: string;
  title: string;
  nodeCount: number;
  generatingNodeId: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface ThreadDetail {
  thread: ThreadSummary;
  nodes: NodeView[];
}

export type ContextEntry =
  | { kind: 'node'; nodeId: string }
  | {
      kind: 'merge';
      nodeId: string;
      common: ContextEntry[];
      sources: Array<{ sourceNodeId: string; entries: ContextEntry[] }>;
    };

export interface NumberedContextNode {
  number: number;
  nodeId: string;
  title: string;
  kind: NodeKind;
  question: string;
  answer: string;
  status: NodeStatus;
  modelSnapshot: ModelSnapshot;
}

export interface ContextPreview {
  threadId: string;
  mode: 'root' | 'message' | 'merge' | 'node';
  entries: ContextEntry[];
  numberedNodes: NumberedContextNode[];
  commonNodeIds: string[];
  sourceGroups: Array<{
    sourceNodeId: string;
    sourceTitle: string;
    addedNodeCount: number;
    entries: ContextEntry[];
  }>;
  excludedSiblings: Array<{ nodeId: string; title: string; descendantCount: number }>;
  estimatedInputTokens: number;
  availableInputTokens: number;
  budgetRatio: number;
  budgetStatus: BudgetStatus;
  budgetMessage: string;
  model: ModelSnapshot;
  promptText: string;
  duplicateMerge: { existingNodeId: string; existingNodeTitle: string } | null;
  similarMerge: { existingNodeId: string; existingNodeTitle: string } | null;
  inclusionWarnings: Array<{
    sourceNodeId: string;
    relatedNodeId: string;
    relation: 'ancestor' | 'descendant';
  }>;
}

export interface GenerationJobView {
  id: string;
  nodeId: string;
  status: 'queued' | 'running' | 'completed' | 'stopped' | 'failed' | 'interrupted';
  partialAnswer: string;
  errorMessage: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface ExportResult {
  filename: string;
  content: string;
  mimeType: string;
}

export interface SummaryResult {
  filename: string;
  markdown: string;
  model: ModelSnapshot;
  promptTokens: number | null;
  completionTokens: number | null;
  tokensEstimated: boolean;
  costEstimate: number | null;
}

export interface BackupThread {
  id: string;
  title: string;
  titleIsDefault: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface BackupNode {
  id: string;
  threadId: string;
  parentId: string | null;
  kind: NodeKind;
  title: string;
  question: string;
  answer: string;
  status: NodeStatus;
  modelSnapshot: ModelSnapshot;
  promptTokens: number | null;
  completionTokens: number | null;
  tokensEstimated: boolean;
  costEstimate: number | null;
  errorMessage: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  completedAt: string | null;
  sources: Array<{ sourceNodeId: string; position: number }>;
}

export interface BackupPersonalModel {
  id: string;
  name: string;
  baseUrl: string;
  providerModel: string;
  contextWindow: number;
  maxOutput: number;
  inputPricePer1M: number | null;
  outputPricePer1M: number | null;
  enabled: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface AccountBackupV1 {
  version: 1;
  exportedAt: string;
  threads: BackupThread[];
  nodes: BackupNode[];
  settings: {
    defaultModel: ModelRef | null;
    lastModel: ModelRef | null;
  };
  personalModels: BackupPersonalModel[];
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}
