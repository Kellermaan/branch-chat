import { z } from 'zod';
import { NODE_TITLE_MAX_LENGTH, QUESTION_MAX_LENGTH, THREAD_TITLE_MAX_LENGTH } from './budget.js';

export const emailSchema = z.string().trim().toLowerCase().email().max(254);
export const passwordSchema = z.string().min(10).max(200);
export const modelSourceSchema = z.enum(['system', 'admin_granted', 'user']);
export const modelRefSchema = z.object({ id: z.string().uuid(), source: modelSourceSchema });
export const questionSchema = z.string().trim().min(1).max(QUESTION_MAX_LENGTH);
export const optionalPriceSchema = z.number().min(0).max(100000).nullable().optional();

export const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(200)
});

export const verifyEmailSchema = z.object({
  token: z.string().min(20).max(300)
});

export const forgotPasswordSchema = z.object({
  email: emailSchema
});

export const resetPasswordSchema = z.object({
  token: z.string().min(20).max(300),
  newPassword: passwordSchema
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: passwordSchema
});

export const deleteAccountSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  confirmEmail: emailSchema
});

export const createThreadSchema = z.object({
  title: z.string().trim().min(1).max(THREAD_TITLE_MAX_LENGTH).optional()
});

export const updateThreadSchema = z.object({
  title: z.string().trim().min(1).max(THREAD_TITLE_MAX_LENGTH),
  version: z.number().int().positive()
});

export const deleteThreadSchema = z.object({
  version: z.number().int().positive(),
  confirm: z.literal(true)
});

export const createNodeSchema = z.object({
  parentId: z.string().uuid().nullable().optional(),
  question: questionSchema,
  model: modelRefSchema
});

export const createMergeSchema = z.object({
  sourceNodeIds: z.array(z.string().uuid()).min(2),
  question: questionSchema,
  model: modelRefSchema,
  allowDuplicate: z.boolean().optional()
});

export const retryNodeSchema = z.object({
  model: modelRefSchema,
  version: z.number().int().positive()
});

export const updateNodeSchema = z.object({
  title: z.string().trim().min(1).max(NODE_TITLE_MAX_LENGTH),
  version: z.number().int().positive()
});

export const deleteNodeSchema = z.object({
  version: z.number().int().positive(),
  confirmSubtree: z.boolean().optional()
});

export const contextPreviewSchema = z.object({
  parentId: z.string().uuid().nullable().optional(),
  sourceNodeIds: z.array(z.string().uuid()).min(2).optional(),
  question: z.string().trim().max(QUESTION_MAX_LENGTH).default(''),
  model: modelRefSchema
});

export const summarySchema = z.object({
  nodeId: z.string().uuid(),
  scope: z.enum(['context', 'subtree']),
  model: modelRefSchema
});

const modelFieldsSchema = z.object({
  name: z.string().trim().min(1).max(80),
  baseUrl: z.string().trim().url().max(500),
  providerModel: z.string().trim().min(1).max(200),
  contextWindow: z.number().int().min(512).max(10_000_000),
  maxOutput: z.number().int().min(1).max(1_000_000),
  inputPricePer1M: optionalPriceSchema,
  outputPricePer1M: optionalPriceSchema
});

export const modelConfigFieldsSchema = modelFieldsSchema.refine(
  (value) => value.maxOutput < value.contextWindow,
  { message: '最大输出必须小于上下文窗口', path: ['maxOutput'] }
);

export const createModelConfigSchema = modelFieldsSchema
  .extend({
    apiKey: z.string().trim().min(1).max(2000),
    currentPassword: z.string().min(1).max(200),
    enabled: z.boolean().optional()
  })
  .refine((value) => value.maxOutput < value.contextWindow, {
    message: '最大输出必须小于上下文窗口',
    path: ['maxOutput']
  });

export const updateModelConfigSchema = modelFieldsSchema
  .partial()
  .extend({
    apiKey: z.string().trim().min(1).max(2000).optional(),
    currentPassword: z.string().min(1).max(200).optional(),
    enabled: z.boolean().optional(),
    version: z.number().int().positive()
  })
  .refine((value) => value.apiKey === undefined || value.currentPassword !== undefined, {
    message: '替换密钥需要重新验证当前密码',
    path: ['currentPassword']
  })
  .refine(
    (value) =>
      value.contextWindow === undefined ||
      value.maxOutput === undefined ||
      value.maxOutput < value.contextWindow,
    { message: '最大输出必须小于上下文窗口', path: ['maxOutput'] }
  );

export const deleteModelConfigSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  version: z.number().int().positive()
});

export const testModelConfigSchema = z
  .object({
    modelConfigId: z.string().uuid().optional(),
    source: modelSourceSchema.optional(),
    name: z.string().trim().min(1).max(80).optional(),
    baseUrl: z.string().trim().url().max(500).optional(),
    providerModel: z.string().trim().min(1).max(200).optional(),
    apiKey: z.string().trim().min(1).max(2000).optional(),
    contextWindow: z.number().int().min(512).max(10_000_000).optional(),
    maxOutput: z.number().int().min(1).max(1_000_000).optional(),
    inputPricePer1M: optionalPriceSchema,
    outputPricePer1M: optionalPriceSchema,
    currentPassword: z.string().min(1).max(200).optional()
  })
  .refine(
    (value) =>
      value.modelConfigId !== undefined ||
      (value.baseUrl !== undefined && value.providerModel !== undefined && value.apiKey !== undefined),
    { message: '请提供已保存模型或完整的新模型配置', path: ['baseUrl'] }
  );

export const updateSettingsSchema = z.object({
  defaultModel: modelRefSchema.nullable().optional()
});

export const createAdminModelSchema = modelFieldsSchema
  .extend({
    source: z.enum(['system', 'admin_granted']),
    apiKey: z.string().trim().min(1).max(2000),
    currentPassword: z.string().min(1).max(200),
    enabled: z.boolean().optional(),
    grantedUserIds: z.array(z.string().uuid()).optional()
  })
  .refine((value) => value.maxOutput < value.contextWindow, {
    message: '最大输出必须小于上下文窗口',
    path: ['maxOutput']
  });

export const updateAdminModelSchema = modelFieldsSchema
  .partial()
  .extend({
    apiKey: z.string().trim().min(1).max(2000).optional(),
    currentPassword: z.string().min(1).max(200).optional(),
    enabled: z.boolean().optional(),
    version: z.number().int().positive(),
    grantedUserIds: z.array(z.string().uuid()).optional()
  })
  .refine((value) => value.apiKey === undefined || value.currentPassword !== undefined, {
    message: '替换密钥需要重新验证当前密码',
    path: ['currentPassword']
  })
  .refine(
    (value) =>
      value.contextWindow === undefined ||
      value.maxOutput === undefined ||
      value.maxOutput < value.contextWindow,
    { message: '最大输出必须小于上下文窗口', path: ['maxOutput'] }
  );

export const adminModelGrantsSchema = z.object({
  userIds: z.array(z.string().uuid())
});

export const adminUserSearchSchema = z.object({
  query: z.string().trim().max(200).optional()
});

export const importBackupSchema = z.object({
  backup: z.unknown(),
  currentPassword: z.string().min(1).max(200),
  confirmReplace: z.literal(true)
});

export const clearAccountDataSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  confirmText: z.literal('清空全部会话数据')
});
