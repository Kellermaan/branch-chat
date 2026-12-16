export const queryKeys = {
  auth: {
    me: ['auth', 'me'] as const
  },
  models: {
    available: ['models', 'available'] as const,
    personal: ['models', 'personal'] as const,
    settings: ['models', 'settings'] as const
  },
  threads: {
    list: ['threads'] as const,
    detail: (threadId: string) => ['threads', threadId] as const
  },
  context: {
    node: (threadId: string, nodeId: string) => ['context', 'node', threadId, nodeId] as const,
    preview: (
      threadId: string,
      parentId: string | null,
      sourceIds: string[],
      modelKey: string,
      question: string
    ) => ['context', 'preview', threadId, parentId, sourceIds.join(','), modelKey, question] as const
  },
  export: {
    summaryPreview: (threadId: string, nodeId: string, scope: string, modelKey: string) =>
      ['export', 'summary-preview', threadId, nodeId, scope, modelKey] as const
  },
  account: {
    overview: ['account', 'overview'] as const
  },
  admin: {
    models: ['admin', 'models'] as const,
    users: (query: string) => ['admin', 'users', query] as const,
    auditLogs: ['admin', 'audit-logs'] as const
  }
};
