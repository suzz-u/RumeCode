import type {
  AgentMode,
  Locale,
  PermissionDecision,
  PermissionKey,
  ProjectIgnoreFilePath,
  ProjectInstructionFilePath,
  ProviderAdapterKind,
  ProviderPresetId,
  ThemePreference,
} from './constants';

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

export interface ProviderPreset {
  id: ProviderPresetId;
  label: string;
  adapter: ProviderAdapterKind;
  baseUrl: string;
  docsUrl: string;
  requiresApiKey: boolean;
  priority: 'primary' | 'additional' | 'custom';
  baseUrlEditable: boolean;
  note?: string;
}

export interface ProviderConfig {
  id: string;
  name: string;
  preset: ProviderPresetId;
  adapter: ProviderAdapterKind;
  baseUrl: string;
  apiKey: string;
  customHeaders: Record<string, string>;
  proxyUrl: string | null;
  enabled: boolean;
  hasApiKey: boolean;
  apiKeyLast4: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface ProviderSummary {
  id: string;
  name: string;
  preset: ProviderPresetId;
  adapter: ProviderAdapterKind;
  baseUrl: string;
  hasApiKey: boolean;
  apiKeyLast4: string | null;
  customHeaderNames: string[];
  proxyUrl: string | null;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ProviderModelInfo {
  id: string;
  displayName?: string;
  contextWindow?: number;
  maxOutputTokens?: number;
  inputModalities?: string[];
  supportsTools?: boolean;
  reasoningEfforts?: string[];
  inputPricePerMillion?: number;
  outputPricePerMillion?: number;
  raw?: JsonObject;
}

export interface ModelConfig {
  id: string;
  providerId: string;
  modelId: string;
  displayName: string;
  contextWindow: number;
  maxOutputTokens: number;
  temperature: number;
  topP: number;
  timeoutMs: number;
  maxRetries: number;
  streaming: boolean;
  reasoningEffort: string | null;
  toolCalling: boolean;
  vision: boolean;
  inputPricePerMillion: number;
  outputPricePerMillion: number;
  fallbackModelId: string | null;
  isFavorite: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ModelWithProvider extends ModelConfig {
  provider: ProviderSummary;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: unknown;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: JsonObject;
  readOnly: boolean;
  category: 'filesystem' | 'terminal' | 'git' | 'development' | 'tasks' | 'documentation';
}

export interface ProviderTextPart {
  type: 'text';
  text: string;
}

export interface ProviderImagePart {
  type: 'image';
  mime: string;
  dataBase64: string;
}

export type ProviderContentPart = ProviderTextPart | ProviderImagePart;

export type ProviderMessage =
  | { role: 'system'; content: string | ProviderContentPart[] }
  | { role: 'user'; content: string | ProviderContentPart[] }
  | { role: 'assistant'; content: string; toolCalls?: ToolCall[] }
  | { role: 'tool'; toolCallId: string; name: string; content: string };

export interface ProviderTool {
  name: string;
  description: string;
  parameters: JsonObject;
}

export interface ProviderStreamRequest {
  model: string;
  messages: ProviderMessage[];
  tools?: ProviderTool[];
  temperature?: number;
  maxOutputTokens?: number;
  topP?: number;
  reasoningEffort?: string | null;
  stream?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface UsageInfo {
  inputTokens: number;
  outputTokens: number;
  cachedTokens?: number;
  estimated?: boolean;
}

export type ProviderFinishReason =
  | 'stop'
  | 'length'
  | 'tool_calls'
  | 'content_filter'
  | 'error'
  | 'unknown';

export type ProviderStreamEvent =
  | { type: 'text'; delta: string }
  | { type: 'reasoning'; delta: string }
  | { type: 'tool_calls'; calls: ToolCall[] }
  | { type: 'usage'; usage: UsageInfo }
  | { type: 'finish'; reason: ProviderFinishReason };

export interface ProviderRuntimeConfig {
  preset: ProviderPresetId;
  adapter: ProviderAdapterKind;
  baseUrl: string;
  apiKey: string;
  customHeaders: Record<string, string>;
  proxyUrl: string | null;
}

export interface ProviderQuotaWindow {
  label: string;
  usedPercent?: number;
  used?: number;
  limit?: number;
  resetsAt?: string;
}

export interface ProviderQuotaInfo {
  source: string;
  fetchedAt: number;
  plan?: string;
  creditsRemaining?: number;
  creditsIncluded?: number;
  currency?: string;
  windows?: ProviderQuotaWindow[];
  note?: string;
}

export interface ChatAttachment {
  kind: 'image' | 'text';
  name: string;
  mime: string;
  size: number;
  dataBase64?: string;
  text?: string;
}

export interface Settings {
  workspaceName: string;
  language: Locale;
  theme: ThemePreference;
  accentColor: string;
  timezone: string;
  dateFormat: 'auto' | 'iso' | 'locale';
  startupScreen: 'chat' | 'projects';
  autoSave: boolean;
  autoSaveDelayMs: number;
  fontFamily: 'default' | 'inter' | 'system';
  fontSize: number;
  animations: boolean;
  density: 'comfortable' | 'compact';
  aiLanguage: Locale | 'auto';
  defaultMode: AgentMode;
  defaultModelId: string | null;
  defaultFallbackModelId: string | null;
  maxSteps: number;
  maxRuntimeMs: number;
  maxTokenBudget: number | null;
  maxCostUsd: number | null;
  monthlyCostBudgetUsd: number | null;
  maxConsecutiveErrors: number;
  loopDetectionThreshold: number;
  autoSummarize: boolean;
  autoRetry: boolean;
  permissionFsRead: PermissionDecision;
  permissionFsWrite: PermissionDecision;
  permissionFsDelete: PermissionDecision;
  permissionCommandExecute: PermissionDecision;
  permissionGitWrite: PermissionDecision;
  permissionTaskWrite: PermissionDecision;
  permissionNetwork: PermissionDecision;
  permissionCheckpointRestore: PermissionDecision;
  editorFontSize: number;
  editorTabSize: number;
  editorWordWrap: boolean;
  editorMinimap: boolean;
  terminalFontSize: number;
  terminalShell: string;
  terminalScrollback: number;
}

export const DEFAULT_SETTINGS: Settings = {
  workspaceName: 'Workspace',
  language: 'en',
  theme: 'dark',
  accentColor: '#3B82F6',
  timezone: 'UTC',
  dateFormat: 'auto',
  startupScreen: 'chat',
  autoSave: true,
  autoSaveDelayMs: 1500,
  fontFamily: 'default',
  fontSize: 14,
  animations: true,
  density: 'comfortable',
  aiLanguage: 'auto',
  defaultMode: 'ask',
  defaultModelId: null,
  defaultFallbackModelId: null,
  maxSteps: 30,
  maxRuntimeMs: 10 * 60 * 1000,
  maxTokenBudget: null,
  maxCostUsd: null,
  monthlyCostBudgetUsd: null,
  maxConsecutiveErrors: 3,
  loopDetectionThreshold: 3,
  autoSummarize: true,
  autoRetry: true,
  permissionFsRead: 'allow',
  permissionFsWrite: 'approval',
  permissionFsDelete: 'approval',
  permissionCommandExecute: 'approval',
  permissionGitWrite: 'approval',
  permissionTaskWrite: 'allow',
  permissionNetwork: 'approval',
  permissionCheckpointRestore: 'approval',
  editorFontSize: 13,
  editorTabSize: 2,
  editorWordWrap: false,
  editorMinimap: true,
  terminalFontSize: 13,
  terminalShell: '/bin/bash',
  terminalScrollback: 5000,
};

export type PermissionMap = Record<PermissionKey, PermissionDecision>;

export function permissionsFromSettings(settings: Settings): PermissionMap {
  return {
    'fs.read': settings.permissionFsRead,
    'fs.write': settings.permissionFsWrite,
    'fs.delete': settings.permissionFsDelete,
    'command.execute': settings.permissionCommandExecute,
    'git.write': settings.permissionGitWrite,
    'task.write': settings.permissionTaskWrite,
    network: settings.permissionNetwork,
    'checkpoint.restore': settings.permissionCheckpointRestore,
  };
}

export type ChatStatus =
  | 'idle'
  | 'queued'
  | 'running'
  | 'awaiting_approval'
  | 'paused'
  | 'error';

export type ToolCallStatus =
  | 'pending'
  | 'pending_approval'
  | 'approved'
  | 'denied'
  | 'running'
  | 'completed'
  | 'error';

export type AgentRunStatus =
  | 'queued'
  | 'running'
  | 'awaiting_approval'
  | 'paused'
  | 'completed'
  | 'error'
  | 'cancelled';

export interface ToolCallDto {
  id: string;
  chatId: string;
  messageId: string;
  toolCallId: string;
  name: string;
  arguments: unknown;
  status: ToolCallStatus;
  result: string | null;
  error: string | null;
  exitCode: number | null;
  durationMs: number | null;
  checkpointId: string | null;
  createdAt: number;
  startedAt: number | null;
  completedAt: number | null;
}

export interface MessageDto {
  id: string;
  chatId: string;
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  reasoning: string | null;
  toolCalls: ToolCall[];
  toolCallId: string | null;
  name: string | null;
  status: string;
  modelDbId: string | null;
  providerName: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  cachedTokens: number | null;
  costUsd: number | null;
  durationMs: number | null;
  ttftMs: number | null;
  finishReason: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  attachments: ChatAttachment[];
  createdAt: number;
}

export interface ChatSummaryDto {
  id: string;
  projectId: string | null;
  title: string;
  mode: AgentMode;
  modelId: string | null;
  maxCostUsd: number | null;
  pinned: boolean;
  parentId: string | null;
  status: ChatStatus;
  summary: string | null;
  summaryThroughMessageId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: number;
  updatedAt: number;
  lastMessagePreview?: string | null;
  messageCount?: number;
}

export interface ChatCompactResult {
  summary: string;
  summaryThroughMessageId: string;
  compactedMessages: number;
  updatedAt: number;
}

export type ProjectPermissionsFileError = 'invalid_json' | 'invalid_schema';

export interface ProjectPermissionsDto {
  globalPolicy: PermissionMap;
  projectOverrides: Partial<PermissionMap>;
  effectivePolicy: PermissionMap;
  fileError: ProjectPermissionsFileError | null;
}

export interface ProjectIgnoreFileDto {
  path: ProjectIgnoreFilePath;
  exists: boolean;
  content: string;
}

export interface ProjectInstructionFileDto {
  path: ProjectInstructionFilePath;
  exists: boolean;
  content: string;
}

export interface SearchReplacePreviewLineDto {
  line: number;
  before: string;
  after: string;
}

export interface SearchReplacePreviewFileDto {
  path: string;
  matchCount: number;
  lines: SearchReplacePreviewLineDto[];
}

export interface SearchReplacePreviewDto {
  files: SearchReplacePreviewFileDto[];
  matchCount: number;
  fileCount: number;
  truncated: boolean;
}

export interface SearchReplaceFailureDto {
  path: string;
  code: string;
  message: string;
}

export interface SearchReplaceResultDto {
  replacedFiles: number;
  replacements: number;
  replacedPaths: string[];
  failures: SearchReplaceFailureDto[];
  truncated: boolean;
}

export interface TaskDto {
  id: string;
  chatId: string;
  projectId: string | null;
  title: string;
  description: string;
  status: 'pending' | 'in_progress' | 'completed' | 'blocked';
  createdAt: number;
  updatedAt: number;
}

export type CheckpointKind = 'snapshot' | 'changes';

export interface CheckpointConflictDto {
  path: string;
  reason: string;
}

export interface CheckpointRestoreDto {
  restoredFiles: number;
  conflicts: CheckpointConflictDto[];
}

export type CheckpointFileChange = 'added' | 'modified' | 'deleted';

export interface CheckpointPreviewFileDto {
  path: string;
  change: CheckpointFileChange;
  conflict: boolean;
  reason: string | null;
}

export interface CheckpointPreviewDto {
  checkpointId: string;
  kind: 'snapshot' | 'changes' | 'empty';
  hasChanges: boolean;
  filesToRestore: number;
  files: CheckpointPreviewFileDto[];
  conflicts: CheckpointConflictDto[];
}

export interface CheckpointDto {
  id: string;
  projectId: string;
  chatId: string | null;
  messageId: string | null;
  label: string;
  createdAt: number;
  restoredAt: number | null;
  kind: CheckpointKind | null;
  fileCount: number | null;
  totalBytes: number | null;
}

export interface AgentRunDto {
  id: string;
  chatId: string;
  status: AgentRunStatus;
  steps: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  consecutiveErrors: number;
  activeMs: number;
  startedAt: number;
  finishedAt: number | null;
  errorCode: string | null;
  errorMessage: string | null;
}

export interface ChatDetailsDto extends ChatSummaryDto {
  messages: MessageDto[];
  toolCalls: ToolCallDto[];
  tasks: TaskDto[];
  checkpoints: CheckpointDto[];
  activeRun: AgentRunDto | null;
  usage: ChatUsageSummary | null;
}

export interface ProjectDto {
  id: string;
  name: string;
  slug: string;
  description: string;
  customInstructions: string;
  defaultModelId: string | null;
  defaultMode: AgentMode;
  isFavorite: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ChatUsageSummary {
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  costUsd: number;
  requests: number;
  estimatedRequests: number;
}

export interface UsageTotals {
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  costUsd: number;
  requests: number;
  successes: number;
  errors: number;
  successRate: number;
  errorRate: number;
  avgDurationMs: number | null;
  avgTtftMs: number | null;
  avgTokensPerSec: number | null;
  maxTokensPerSec: number | null;
  estimatedRequests: number;
  measuredRequests: number;
}

export interface UsageBreakdown {
  id: string;
  name: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  costUsd: number;
  requests: number;
  errors: number;
}

export interface UsageBucket {
  date: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  costUsd: number;
  requests: number;
  errors: number;
}

export interface UsageRecordDto {
  id: string;
  chatId: string | null;
  projectId: string | null;
  providerId: string | null;
  modelDbId: string | null;
  providerName: string;
  modelName: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  costUsd: number;
  estimated: boolean;
  durationMs: number;
  ttftMs: number | null;
  generationMs: number | null;
  tokensPerSec: number | null;
  status: string;
  errorCode: string | null;
  createdAt: number;
}

export type UsageRange = 'today' | '7d' | '30d' | 'all';

export interface UsageDashboardDto {
  range: UsageRange;
  offset: number;
  since: number | null;
  periodStart: number | null;
  periodEnd: number | null;
  canGoNext: boolean;
  totals: UsageTotals;
  daily: UsageBucket[];
  byModel: UsageBreakdown[];
  byProvider: UsageBreakdown[];
  byProject: UsageBreakdown[];
  recent: UsageRecordDto[];
}

export interface MonthlyUsageDto {
  monthStart: number;
  costUsd: number;
  requests: number;
  estimatedRequests: number;
}

export interface UpdateAssetDto {
  name: string;
  url: string;
  size: number;
}

export interface UpdateCheckResult {
  currentVersion: string;
  repository: string;
  checkedAt: number;
  fromCache: boolean;
  latestVersion: string | null;
  updateAvailable: boolean;
  releaseUrl: string | null;
  releaseName: string | null;
  publishedAt: string | null;
  notes: string | null;
  assets: UpdateAssetDto[];
  installMode: UpdateInstallMode;
  error: { code: string; message: string } | null;
}

export type UpdateInstallMode = 'portable' | 'docker' | 'source';

export interface UpdateApplyResultDto {
  updatedTo: string;
  restartRequired: boolean;
  output: string | null;
}

export interface PromptTemplateDto {
  id: string;
  name: string;
  content: string;
  createdAt: number;
  updatedAt: number;
}

export interface AgentRunHistoryDto {
  id: string;
  chatId: string;
  chatTitle: string;
  status: string;
  modelName: string | null;
  steps: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  durationMs: number;
  toolCallCount: number;
  startedAt: number;
  finishedAt: number | null;
  errorCode: string | null;
  errorMessage: string | null;
}

export type SetupStatusDto = {
  needsSetup: boolean;
  version: string;
  language: Locale;
  theme: ThemePreference;
};

export interface AuthUserDto {
  id: string;
  username: string;
}

export interface AuthSessionDto {
  id: string;
  userAgent: string | null;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
  current: boolean;
}

export interface ApiErrorPayload {
  error: {
    code: string;
    message: string;
    details?: string | null;
    providerCode?: string | null;
    providerStatus?: number | null;
    retryable?: boolean | null;
  };
}

export interface GitChangeDto {
  path: string;
  oldPath?: string;
  status: string;
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
  conflicted: boolean;
}

export interface GitStatusDto {
  isRepo: boolean;
  branch: string | null;
  detached: boolean;
  initial: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
  unpushed: number;
  changes: GitChangeDto[];
}

export interface GitCommitDto {
  hash: string;
  author: string;
  date: string;
  subject: string;
}

export interface GitCommitMessageDto {
  message: string;
}

export interface GitCommitFileDto {
  path: string;
  change: 'A' | 'M' | 'D' | 'R' | 'T';
  oldPath?: string;
}

export interface GitCommitFileContentDto {
  path: string;
  content: string;
  binary: boolean;
  size: number;
}

export interface ProviderModelImportResultDto {
  added: ModelWithProvider[];
  skipped: string[];
}

export interface ModelContentDto {
  path: string;
  content: string;
  binary: boolean;
  size: number;
}

export interface GitPushResultDto {
  branch: string;
  pushed: number;
  upstream: string;
}

export interface GitPullResultDto {
  branch: string;
  pulled: number;
  upstream: string;
}

export interface GitBranchDto {
  name: string;
  current: boolean;
  hash: string;
}

export type AgentStreamEvent =
  | {
      type: 'chat.status';
      status: ChatStatus;
      errorCode?: string | null;
      errorMessage?: string | null;
      runId?: string | null;
    }
  | {
      type: 'chat.compacted';
      summary: string;
      summaryThroughMessageId: string;
      compactedMessages: number;
      updatedAt: number;
    }
  | { type: 'message.created'; message: MessageDto }
  | { type: 'message.delta'; messageId: string; delta: string }
  | { type: 'message.reasoning_delta'; messageId: string; delta: string }
  | { type: 'message.completed'; message: MessageDto }
  | { type: 'tool.updated'; toolCall: ToolCallDto }
  | { type: 'tool.approval_required'; toolCall: ToolCallDto }
  | { type: 'checkpoint.created'; checkpoint: CheckpointDto }
  | { type: 'task.updated'; task: TaskDto }
  | {
      type: 'run.usage';
      usage: {
        inputTokens: number;
        outputTokens: number;
        cachedTokens: number;
        costUsd: number;
        estimated: boolean;
        durationMs: number;
        ttftMs: number | null;
        tokensPerSec: number | null;
      };
    }
  | { type: 'run.error'; code: string; message: string; recoverable?: boolean }
  | { type: 'run.completed'; runId: string }
  | { type: 'run.paused'; runId: string; code?: string | null };


