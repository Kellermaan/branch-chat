import type {
  AvailableModel,
  ModelRef,
  ModelSource,
  UserModelConfigView,
  UserSettingsView
} from '@branch-chat/shared';
import { apiRequest } from '../../lib/api';

export interface UserModelFields {
  name: string;
  baseUrl: string;
  providerModel: string;
  contextWindow: number;
  maxOutput: number;
  inputPricePer1M: number | null;
  outputPricePer1M: number | null;
}

export interface CreateUserModelInput extends UserModelFields {
  apiKey: string;
  currentPassword: string;
  enabled?: boolean;
}

export interface UpdateUserModelInput extends Partial<UserModelFields> {
  apiKey?: string;
  currentPassword?: string;
  enabled?: boolean;
  version: number;
}

export interface TestConnectionInput {
  modelConfigId?: string;
  baseUrl?: string;
  providerModel?: string;
  apiKey?: string;
  contextWindow?: number;
  maxOutput?: number;
}

export const modelsApi = {
  available: async () =>
    (await apiRequest<{ models: AvailableModel[] }>('/api/models/available')).models,
  personal: async () =>
    (await apiRequest<{ models: UserModelConfigView[] }>('/api/models/personal')).models,
  createPersonal: async (input: CreateUserModelInput) =>
    (await apiRequest<{ model: UserModelConfigView }>('/api/models/personal', {
      method: 'POST',
      body: input
    })).model,
  updatePersonal: async (modelId: string, input: UpdateUserModelInput) =>
    (await apiRequest<{ model: UserModelConfigView }>(`/api/models/personal/${modelId}`, {
      method: 'PATCH',
      body: input
    })).model,
  deletePersonal: (modelId: string, currentPassword: string, version: number) =>
    apiRequest<void>(`/api/models/personal/${modelId}`, {
      method: 'DELETE',
      body: { currentPassword, version }
    }),
  testConnection: (input: TestConnectionInput) =>
    apiRequest<{ ok: true }>('/api/models/test-connection', { method: 'POST', body: input }),
  settings: async () =>
    (await apiRequest<{ settings: UserSettingsView }>('/api/models/settings')).settings,
  setDefaultModel: async (defaultModel: ModelRef | null) =>
    (await apiRequest<{ settings: UserSettingsView }>('/api/models/settings', {
      method: 'PATCH',
      body: { defaultModel }
    })).settings
};

export const MODEL_SOURCE_ORDER: ModelSource[] = ['system', 'admin_granted', 'user'];

export function isSameModelRef(
  left: ModelRef | null | undefined,
  right: ModelRef | null | undefined
): boolean {
  return Boolean(left && right && left.id === right.id && left.source === right.source);
}

export function findAvailableModel(
  models: AvailableModel[],
  ref: ModelRef | null | undefined
): AvailableModel | null {
  if (!ref) {
    return null;
  }
  return models.find((model) => model.modelId === ref.id && model.source === ref.source) ?? null;
}

export function pickPreferredModel(
  models: AvailableModel[],
  settings: UserSettingsView | null | undefined,
  current?: ModelRef | null
): ModelRef | null {
  if (findAvailableModel(models, current)) {
    return { id: current!.id, source: current!.source };
  }
  if (findAvailableModel(models, settings?.defaultModel)) {
    return { id: settings!.defaultModel!.id, source: settings!.defaultModel!.source };
  }
  if (findAvailableModel(models, settings?.lastModel)) {
    return { id: settings!.lastModel!.id, source: settings!.lastModel!.source };
  }
  const first = models[0];
  return first ? { id: first.modelId, source: first.source } : null;
}
