import { z } from 'zod';
import {
  AGENT_MODES,
  LIMITS,
  LOCALES,
  PERMISSION_DECISIONS,
  PROJECT_IGNORE_FILE_PATHS,
  PROJECT_INSTRUCTION_FILE_PATHS,
  PROVIDER_ADAPTERS,
  PROVIDER_PRESET_IDS,
  THEMES,
} from './constants';
import type { Settings } from './types';

const trimmedString = (min: number, max: number) => z.string().trim().min(min).max(max);

const noControlChars = (value: string) => !/[\r\n\u0000]/.test(value);

export const httpUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'Must be a valid http or https URL')
  .refine((value) => {
    try {
      const url = new URL(value);
      return !url.username && !url.password;
    } catch {
      return false;
    }
  }, 'Do not put credentials in the URL; use the API key field')
  .transform((value) => value.replace(/\/+$/, ''));

export const optionalHttpUrlSchema = z
  .union([httpUrlSchema, z.literal(''), z.null()])
  .optional()
  .transform((value) => (value ? value : null));

export const customHeadersSchema = z
  .record(z.string(), z.string().max(4096))
  .refine((headers) => Object.keys(headers).length <= 20, 'At most 20 custom headers')
  .refine(
    (headers) =>
      Object.entries(headers).every(([name, value]) => name.length > 0 && name.length <= 128 && noControlChars(name) && noControlChars(value)),
    'Header names and values must be single-line text',
  );

export const providerPresetSchema = z.enum(PROVIDER_PRESET_IDS);
export const providerAdapterSchema = z.enum(PROVIDER_ADAPTERS);

export const providerDraftSchema = z.object({
  name: trimmedString(1, 80).optional(),
  preset: providerPresetSchema,
  adapter: providerAdapterSchema,
  baseUrl: httpUrlSchema,
  apiKey: z.string().max(2048).optional().default(''),
  customHeaders: customHeadersSchema.optional().default({}),
  proxyUrl: optionalHttpUrlSchema,
  enabled: z.boolean().optional().default(true),
});

export const providerCreateSchema = providerDraftSchema.extend({
  name: trimmedString(1, 80),
});

export const providerUpdateSchema = z.object({
  name: trimmedString(1, 80).optional(),
  preset: providerPresetSchema.optional(),
  adapter: providerAdapterSchema.optional(),
  baseUrl: httpUrlSchema.optional(),
  apiKey: z.string().max(2048).optional(),
  clearApiKey: z.boolean().optional(),
  customHeaders: customHeadersSchema.optional(),
  proxyUrl: z
    .union([httpUrlSchema, z.literal(''), z.null()])
    .optional()
    .transform((value) => (value === undefined ? undefined : value ? value : null)),
  enabled: z.boolean().optional(),
});

export const providerModelImportSchema = z.object({
  modelIds: z.array(z.string().min(1).max(300)).max(500).optional(),
});

export const promptTemplateCreateSchema = z.object({
  name: trimmedString(1, 100),
  content: z.string().trim().min(1).max(10_000),
});

export const gitRestoreFileSchema = z.object({
  ref: z.string().min(1).max(200),
  path: z.string().min(1).max(1000),
});

export const modelInputSchema = z.object({
  providerId: z.string().min(1).max(100),
  modelId: trimmedString(1, 200),
  displayName: trimmedString(1, 200),
  contextWindow: z.number().int().min(1024).max(LIMITS.maxContextWindow),
  maxOutputTokens: z.number().int().min(1).max(LIMITS.maxOutputTokens),
  temperature: z.number().min(0).max(2),
  topP: z.number().min(0).max(1),
  timeoutMs: z.number().int().min(5_000).max(LIMITS.maxTimeoutMs),
  maxRetries: z.number().int().min(0).max(LIMITS.maxRetries),
  streaming: z.boolean(),
  reasoningEffort: z.enum(['none', 'minimal', 'low', 'medium', 'high', 'max']).nullable(),
  toolCalling: z.boolean(),
  vision: z.boolean(),
  inputPricePerMillion: z.number().min(0).max(1_000_000),
  outputPricePerMillion: z.number().min(0).max(1_000_000),
  fallbackModelId: z.string().min(1).max(100).nullable(),
  isFavorite: z.boolean().optional().default(false),
});

export const modelUpdateSchema = modelInputSchema.omit({ providerId: true }).partial();

export const setupSchema = z.object({
  language: z.enum(LOCALES),
  adminUsername: z
    .string()
    .trim()
    .min(3)
    .max(64)
    .regex(/^[a-zA-Z0-9_.-]+$/, 'Use letters, numbers, dot, underscore or hyphen'),
  adminPassword: z.string().min(10).max(200),
  theme: z.enum(THEMES),
  workspaceName: trimmedString(1, 80).optional().default('Workspace'),
  aiLanguage: z.enum(LOCALES).or(z.literal('auto')).optional().default('auto'),
  provider: providerDraftSchema.optional(),
  model: z
    .object({
      modelId: trimmedString(1, 200),
      displayName: trimmedString(1, 200),
      contextWindow: z.number().int().min(1024).max(LIMITS.maxContextWindow),
      maxOutputTokens: z.number().int().min(1).max(LIMITS.maxOutputTokens),
      toolCalling: z.boolean(),
      vision: z.boolean(),
      reasoningEffort: z.enum(['none', 'minimal', 'low', 'medium', 'high', 'max']).nullable().optional(),
      inputPricePerMillion: z.number().min(0).optional().default(0),
      outputPricePerMillion: z.number().min(0).optional().default(0),
    })
    .optional(),
});

export const loginSchema = z.object({
  username: trimmedString(1, 64),
  password: z.string().min(1).max(300),
});

export const passwordChangeSchema = z.object({
  currentPassword: z.string().min(1).max(300),
  newPassword: z.string().min(10).max(200),
});

export const attachmentSchema = z
  .object({
    kind: z.enum(['image', 'text']),
    name: trimmedString(1, 255),
    mime: trimmedString(1, 128),
    size: z.number().int().min(0).max(LIMITS.maxAttachmentBytes),
    dataBase64: z.string().max(7_000_000).optional(),
    text: z.string().max(LIMITS.maxTextAttachmentBytes).optional(),
  })
  .superRefine((attachment, ctx) => {
    if (attachment.kind === 'image') {
      if (!attachment.dataBase64) {
        ctx.addIssue({ code: 'custom', message: 'Image attachment data is required', path: ['dataBase64'] });
      }
      if (!attachment.mime.startsWith('image/')) {
        ctx.addIssue({ code: 'custom', message: 'Image attachment must have an image MIME type', path: ['mime'] });
      }
    } else if (typeof attachment.text !== 'string') {
      ctx.addIssue({ code: 'custom', message: 'Text attachment content is required', path: ['text'] });
    }
  });

export const chatModeSchema = z.enum(AGENT_MODES);

export const chatCreateSchema = z.object({
  projectId: z.string().min(1).max(100).nullable().optional().default(null),
  title: trimmedString(1, 200).optional(),
  mode: chatModeSchema.optional(),
  modelId: z.string().min(1).max(100).nullable().optional().default(null),
  maxCostUsd: z.number().min(0).max(1_000_000).nullable().optional(),
  pinned: z.boolean().optional().default(false),
});

export const chatUpdateSchema = z.object({
  title: trimmedString(1, 200).optional(),
  mode: chatModeSchema.optional(),
  modelId: z.string().min(1).max(100).nullable().optional(),
  maxCostUsd: z.number().min(0).max(1_000_000).nullable().optional(),
  pinned: z.boolean().optional(),
  projectId: z.string().min(1).max(100).nullable().optional(),
});

export const chatSendSchema = z
  .object({
    content: z.string().max(LIMITS.maxMessageChars).default(''),
    attachments: z.array(attachmentSchema).max(LIMITS.maxAttachments).optional().default([]),
    mode: chatModeSchema.optional(),
    modelId: z.string().min(1).max(100).nullable().optional(),
    maxCostUsd: z.number().min(0).max(1_000_000).nullable().optional(),
    selectionContext: z
      .object({
        path: trimmedString(1, 500),
        text: z.string().max(100_000),
      })
      .optional(),
  })
  .superRefine((value, ctx) => {
    if (!value.content.trim() && value.attachments.length === 0 && !value.selectionContext) {
      ctx.addIssue({ code: 'custom', message: 'Write a message or attach a file', path: ['content'] });
    }
  });

export const approvalDecisionSchema = z.object({
  decision: z.enum(['approve', 'deny']),
});

export const projectCreateSchema = z.object({
  name: trimmedString(1, 120),
  description: z.string().trim().max(2000).optional().default(''),
});

export const projectUpdateSchema = z.object({
  name: trimmedString(1, 120).optional(),
  description: z.string().trim().max(2000).optional(),
  customInstructions: z.string().max(50_000).optional(),
  defaultModelId: z.string().min(1).max(100).nullable().optional(),
  defaultMode: chatModeSchema.optional(),
});

export const gitCloneSchema = z.object({
  url: z
    .string()
    .trim()
    .min(1)
    .max(2048)
    .refine((value) => /^https:\/\/[^\s]+$/i.test(value), 'Use an https Git URL'),
  name: trimmedString(1, 120).optional(),
});

export const taskCreateSchema = z.object({
  title: trimmedString(1, 200),
  description: z.string().max(5000).optional().default(''),
});

export const taskUpdateSchema = z.object({
  title: trimmedString(1, 200).optional(),
  description: z.string().max(5000).optional(),
  status: z.enum(['pending', 'in_progress', 'completed', 'blocked']).optional(),
});

export const fileWriteSchema = z.object({
  path: z.string().min(1).max(1000),
  content: z.string().max(LIMITS.fileWriteBytes),
});

export const fileCreateSchema = z.object({
  path: z.string().min(1).max(1000),
  content: z.string().max(LIMITS.fileWriteBytes).optional().default(''),
  directory: z.boolean().optional().default(false),
});

export const fileMoveSchema = z.object({
  from: z.string().min(1).max(1000),
  to: z.string().min(1).max(1000),
  copy: z.boolean().optional().default(false),
});

export const fileDeleteSchema = z.object({
  path: z.string().min(1).max(1000),
});

export const searchReplaceSchema = z.object({
  pattern: z
    .string()
    .min(1)
    .max(500)
    .refine((value) => !value.includes('\0'), 'The pattern cannot contain null bytes'),
  replacement: z
    .string()
    .max(5000)
    .refine((value) => !value.includes('\0'), 'The replacement cannot contain null bytes'),
  path: z.string().min(1).max(1000).optional(),
  regex: z.boolean().optional().default(false),
  caseSensitive: z.boolean().optional().default(false),
});

export const settingsUpdateSchema = z.object({
  workspaceName: trimmedString(1, 80).optional(),
  language: z.enum(LOCALES).optional(),
  theme: z.enum(THEMES).optional(),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  timezone: z.string().min(1).max(100).optional(),
  dateFormat: z.enum(['auto', 'iso', 'locale']).optional(),
  startupScreen: z.enum(['chat', 'projects']).optional(),
  autoSave: z.boolean().optional(),
  autoSaveDelayMs: z.number().int().min(300).max(30_000).optional(),
  fontFamily: z.enum(['default', 'inter', 'system']).optional(),
  fontSize: z.number().int().min(11).max(20).optional(),
  animations: z.boolean().optional(),
  density: z.enum(['comfortable', 'compact']).optional(),
  aiLanguage: z.enum(LOCALES).or(z.literal('auto')).optional(),
  defaultMode: chatModeSchema.optional(),
  defaultModelId: z.string().min(1).max(100).nullable().optional(),
  defaultFallbackModelId: z.string().min(1).max(100).nullable().optional(),
  maxSteps: z.number().int().min(1).max(LIMITS.maxSteps).optional(),
  maxRuntimeMs: z.number().int().min(10_000).max(LIMITS.maxRuntimeMs).optional(),
  maxTokenBudget: z.number().int().min(1000).max(100_000_000).nullable().optional(),
  maxCostUsd: z.number().min(0).max(1_000_000).nullable().optional(),
  monthlyCostBudgetUsd: z.number().min(0).max(1_000_000).nullable().optional(),
  maxConsecutiveErrors: z.number().int().min(1).max(LIMITS.maxConsecutiveErrors).optional(),
  loopDetectionThreshold: z.number().int().min(2).max(10).optional(),
  autoSummarize: z.boolean().optional(),
  autoRetry: z.boolean().optional(),
  permissionFsRead: z.enum(PERMISSION_DECISIONS).optional(),
  permissionFsWrite: z.enum(PERMISSION_DECISIONS).optional(),
  permissionFsDelete: z.enum(PERMISSION_DECISIONS).optional(),
  permissionCommandExecute: z.enum(PERMISSION_DECISIONS).optional(),
  permissionGitWrite: z.enum(PERMISSION_DECISIONS).optional(),
  permissionTaskWrite: z.enum(PERMISSION_DECISIONS).optional(),
  permissionNetwork: z.enum(PERMISSION_DECISIONS).optional(),
  permissionCheckpointRestore: z.enum(PERMISSION_DECISIONS).optional(),
  editorFontSize: z.number().int().min(10).max(24).optional(),
  editorTabSize: z.number().int().min(1).max(8).optional(),
  editorWordWrap: z.boolean().optional(),
  editorMinimap: z.boolean().optional(),
  terminalFontSize: z.number().int().min(10).max(24).optional(),
  terminalShell: trimmedString(1, 64).regex(/^\/[a-zA-Z0-9_./-]+$/).optional(),
  terminalScrollback: z.number().int().min(500).max(50_000).optional(),
}) satisfies z.ZodType<Partial<Settings>>;

export const permissionsFileSchema = z.object({
  fs: z
    .object({
      read: z.enum(PERMISSION_DECISIONS).optional(),
      write: z.enum(PERMISSION_DECISIONS).optional(),
      delete: z.enum(PERMISSION_DECISIONS).optional(),
    })
    .optional(),
  command: z
    .object({
      execute: z.enum(PERMISSION_DECISIONS).optional(),
    })
    .optional(),
  git: z
    .object({
      write: z.enum(PERMISSION_DECISIONS).optional(),
    })
    .optional(),
  task: z
    .object({
      write: z.enum(PERMISSION_DECISIONS).optional(),
    })
    .optional(),
  network: z.enum(PERMISSION_DECISIONS).optional(),
  checkpoint: z
    .object({
      restore: z.enum(PERMISSION_DECISIONS).optional(),
    })
    .optional(),
});

export const projectPermissionOverridesSchema = z.object({
  'fs.read': z.enum(PERMISSION_DECISIONS).optional(),
  'fs.write': z.enum(PERMISSION_DECISIONS).optional(),
  'fs.delete': z.enum(PERMISSION_DECISIONS).optional(),
  'command.execute': z.enum(PERMISSION_DECISIONS).optional(),
  'git.write': z.enum(PERMISSION_DECISIONS).optional(),
  'task.write': z.enum(PERMISSION_DECISIONS).optional(),
  network: z.enum(PERMISSION_DECISIONS).optional(),
  'checkpoint.restore': z.enum(PERMISSION_DECISIONS).optional(),
});

export const projectPermissionsUpdateSchema = z.object({
  permissions: projectPermissionOverridesSchema,
});

export const projectIgnoreFileUpdateSchema = z.object({
  path: z.enum(PROJECT_IGNORE_FILE_PATHS),
  content: z.string().max(LIMITS.fileWriteBytes),
});

export const projectInstructionFileUpdateSchema = z.object({
  path: z.enum(PROJECT_INSTRUCTION_FILE_PATHS),
  content: z.string().max(LIMITS.fileWriteBytes),
});

export const checkpointRestoreSchema = z.object({
  checkpointId: z.string().min(1).max(100),
});

export const checkpointRestoreRequestSchema = z.object({
  paths: z.array(z.string().min(1).max(1000)).max(5000).optional(),
});

export const taskStatusSchema = z.enum(['pending', 'in_progress', 'completed', 'blocked']);

export const providerNameFromPreset = (preset: string): string =>
  preset
    .split('-')
    .map((part) => (part ? part[0]!.toUpperCase() + part.slice(1) : part))
    .join(' ');
