import type {
  AgentRunHistoryDto,
  AuthSessionDto,
  AuthUserDto,
  ChatAttachment,
  ChatCompactResult,
  ChatDetailsDto,
  ChatSummaryDto,
  CheckpointDto,
  CheckpointPreviewDto,
  CheckpointRestoreDto,
  GitBranchDto,
  GitCommitDto,
  GitCommitFileContentDto,
  GitCommitFileDto,
  GitCommitMessageDto,
  GitPullResultDto,
  GitPushResultDto,
  GitStatusDto,
  ModelWithProvider,
  MonthlyUsageDto,
  PermissionMap,
  ProjectDto,
  ProjectIgnoreFileDto,
  ProjectIgnoreFilePath,
  ProjectInstructionFileDto,
  ProjectInstructionFilePath,
  ProjectPermissionsDto,
  PromptTemplateDto,
  ProviderModelImportResultDto,
  ProviderModelInfo,
  ProviderQuotaInfo,
  ProviderSummary,
  SearchReplacePreviewDto,
  SearchReplaceResultDto,
  Settings,
  SetupStatusDto,
  UpdateApplyResultDto,
  UpdateCheckResult,
  UsageDashboardDto,
  UsageRange,
} from '@rumecode/shared';

export class ApiClientError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details: string | null;
  readonly providerCode: string | null;
  readonly providerStatus: number | null;
  readonly retryable: boolean | null;

  constructor(input: {
    code: string;
    message: string;
    status: number;
    details?: string | null;
    providerCode?: string | null;
    providerStatus?: number | null;
    retryable?: boolean | null;
  }) {
    super(input.message);
    this.name = 'ApiClientError';
    this.code = input.code;
    this.status = input.status;
    this.details = input.details ?? null;
    this.providerCode = input.providerCode ?? null;
    this.providerStatus = input.providerStatus ?? null;
    this.retryable = input.retryable ?? null;
  }
}

export interface ProviderTestResponse {
  ok: boolean;
  models?: ProviderModelInfo[];
  message?: string | null;
  error?: {
    code: string;
    message: string;
    details: string | null;
    providerCode: string | null;
    providerStatus: number | null;
    retryable: boolean;
  };
}

export interface RunnerFileNode {
  name: string;
  path: string;
  type: 'file' | 'directory' | 'symlink';
  size?: number;
  modifiedAt?: number;
  children?: RunnerFileNode[];
  truncated?: boolean;
}

export interface FileTreeResponse {
  path: string;
  entries: RunnerFileNode[];
  truncated: boolean;
}

export interface FileReadResponse {
  path: string;
  content: string;
  binary: boolean;
  size: number;
  mode: number;
  modifiedAt: number;
  totalLines: number;
  startLine: number;
  endLine: number;
  truncated: boolean;
}

export interface FileInfoResponse {
  path: string;
  type: 'file' | 'directory' | 'symlink' | 'other';
  exists: boolean;
  size?: number;
  modifiedAt?: number;
  mode?: number;
  linkTarget?: string;
}

export interface SearchFilesResponse {
  matches: Array<{ path: string; type: string; size?: number; modifiedAt?: number }>;
  truncated: boolean;
}

export interface SearchContentResponse {
  matches: Array<{ path: string; line: number; text: string }>;
  truncated: boolean;
}

export interface GitDiffResponse {
  diff: string;
  truncated: boolean;
}

export interface GitLogResponse {
  commits: GitCommitDto[];
}

export interface GitShowResponse {
  output: string;
  truncated: boolean;
}

export interface GitBranchesResponse {
  branches: GitBranchDto[];
}

export interface InspectDependenciesResponse {
  manifests: unknown[];
  lockfiles: Array<{ file: string; size: number }>;
  installed: Record<string, boolean>;
  notes: string[];
}

export type CheckpointRestoreResponse = CheckpointRestoreDto;
export type CheckpointPreviewResponse = CheckpointPreviewDto;

export interface ProviderLimitsResponse {
  available: boolean;
  quota: ProviderQuotaInfo | null;
  reason: string | null;
}

export interface ChatEventStreamOptions {
  lastEventId?: string;
}

function queryString(params: Record<string, string | number | boolean | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

async function parseError(response: Response): Promise<ApiClientError> {
  let payload: unknown = null;
  const contentType = response.headers.get('content-type') ?? '';
  try {
    if (contentType.includes('application/json')) payload = await response.json();
    else {
      const text = await response.text();
      payload = text ? { error: { code: 'API_ERROR', message: text.slice(0, 1000) } } : null;
    }
  } catch {
    payload = null;
  }
  const error =
    payload &&
    typeof payload === 'object' &&
    (payload as { error?: unknown }).error &&
    typeof (payload as { error?: unknown }).error === 'object'
      ? ((payload as { error: Record<string, unknown> }).error)
      : {};
  return new ApiClientError({
    code: typeof error.code === 'string' ? error.code : 'API_ERROR',
    message:
      typeof error.message === 'string'
        ? error.message
        : `The server returned HTTP ${response.status}.`,
    status: response.status,
    details: typeof error.details === 'string' ? error.details : null,
    providerCode: typeof error.providerCode === 'string' ? error.providerCode : null,
    providerStatus: typeof error.providerStatus === 'number' ? error.providerStatus : null,
    retryable: typeof error.retryable === 'boolean' ? error.retryable : null,
  });
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  expectBinary = false,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      credentials: 'same-origin',
      ...init,
    });
  } catch {
    throw new ApiClientError({
      code: 'NETWORK_ERROR',
      message: 'Network error. Check that the RumeCode server is running.',
      status: 0,
    });
  }
  if (!response.ok) throw await parseError(response);
  if (expectBinary) return (await response.blob()) as T;
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

function jsonRequest<T>(path: string, method: string, body?: unknown): Promise<T> {
  return request<T>(path, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export const api = {
  getSetupStatus: () => request<SetupStatusDto>('/api/setup/status'),
  setupProviderTest: (provider: unknown) =>
    request<ProviderTestResponse>('/api/setup/provider-test', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(provider),
    }),
  setup: (payload: unknown) => jsonRequest<{ ok: boolean }>('/api/setup', 'POST', payload),
  login: (username: string, password: string) =>
    jsonRequest<{ user: AuthUserDto }>('/api/auth/login', 'POST', { username, password }),
  logout: () => jsonRequest<{ ok: boolean }>('/api/auth/logout', 'POST'),
  changePassword: (currentPassword: string, newPassword: string) =>
    jsonRequest<{ ok: boolean }>('/api/auth/password', 'POST', {
      currentPassword,
      newPassword,
    }),
  revokeOtherSessions: () =>
    jsonRequest<{ ok: boolean; revoked: number }>(
      '/api/auth/sessions/revoke-others',
      'POST',
      {},
    ),
  listAuthSessions: () => request<{ sessions: AuthSessionDto[] }>('/api/auth/sessions'),
  revokeAuthSession: (id: string) =>
    jsonRequest<{ ok: boolean }>(
      `/api/auth/sessions/${encodeURIComponent(id)}`,
      'DELETE',
    ),
  getMe: () =>
    request<{ needsSetup: boolean; user: AuthUserDto | null }>('/api/auth/me'),

  getSettings: () => request<Settings>('/api/settings'),
  updateSettings: (patch: Partial<Settings>) =>
    jsonRequest<Settings>('/api/settings', 'PATCH', patch),
  checkUpdates: (force = false) =>
    request<UpdateCheckResult>(
      `/api/updates/check${queryString({ force: force ? 1 : undefined })}`,
    ),
  applyUpdate: () => jsonRequest<UpdateApplyResultDto>('/api/updates/apply', 'POST', {}),
  exportData: () => request<Blob>('/api/data/export', {}, true),
  listPromptTemplates: () =>
    request<{ templates: PromptTemplateDto[] }>('/api/prompt-templates'),
  createPromptTemplate: (payload: { name: string; content: string }) =>
    jsonRequest<{ template: PromptTemplateDto }>('/api/prompt-templates', 'POST', payload),
  deletePromptTemplate: (id: string) =>
    jsonRequest<{ ok: boolean }>(
      `/api/prompt-templates/${encodeURIComponent(id)}`,
      'DELETE',
    ),

  listProviders: () => request<{ providers: ProviderSummary[] }>('/api/providers'),
  createProvider: (payload: unknown) =>
    jsonRequest<{ provider: ProviderSummary }>('/api/providers', 'POST', payload),
  updateProvider: (id: string, payload: unknown) =>
    jsonRequest<{ provider: ProviderSummary }>(`/api/providers/${encodeURIComponent(id)}`, 'PATCH', payload),
  deleteProvider: (id: string) =>
    jsonRequest<{ ok: boolean }>(`/api/providers/${encodeURIComponent(id)}`, 'DELETE'),
  testProvider: (id: string) =>
    jsonRequest<ProviderTestResponse>(`/api/providers/${encodeURIComponent(id)}/test`, 'POST', {}),
  testProviderDraft: (payload: unknown) =>
    jsonRequest<ProviderTestResponse>('/api/providers/test', 'POST', payload),
  discoverModels: (id: string) =>
    request<{ models: ProviderModelInfo[] }>(
      `/api/providers/${encodeURIComponent(id)}/models/discover`,
    ),
  importProviderModels: (id: string, modelIds?: string[]) =>
    jsonRequest<ProviderModelImportResultDto>(
      `/api/providers/${encodeURIComponent(id)}/models/import`,
      'POST',
      modelIds ? { modelIds } : {},
    ),
  providerLimits: (id: string) =>
    request<ProviderLimitsResponse>(`/api/providers/${encodeURIComponent(id)}/limits`),

  listModels: () => request<{ models: ModelWithProvider[] }>('/api/models'),
  createModel: (payload: unknown) =>
    jsonRequest<{ model: ModelWithProvider }>('/api/models', 'POST', payload),
  updateModel: (id: string, payload: unknown) =>
    jsonRequest<{ model: ModelWithProvider }>(`/api/models/${encodeURIComponent(id)}`, 'PATCH', payload),
  deleteModel: (id: string) =>
    jsonRequest<{ ok: boolean }>(`/api/models/${encodeURIComponent(id)}`, 'DELETE'),

  listProjects: () => request<{ projects: ProjectDto[] }>('/api/projects'),
  createProject: (payload: { name: string; description?: string }) =>
    jsonRequest<{ project: ProjectDto }>('/api/projects', 'POST', payload),
  cloneProject: (payload: { url: string; name?: string }) =>
    jsonRequest<{ project: ProjectDto }>('/api/projects/clone', 'POST', payload),
  importProjectZip: (name: string, data: ArrayBuffer) =>
    request<{ project: ProjectDto }>(
      `/api/projects/import-zip${queryString({ name })}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/zip' },
        body: data,
      },
    ),
  getProject: (id: string) =>
    request<{ project: ProjectDto }>(`/api/projects/${encodeURIComponent(id)}`),
  updateProject: (id: string, patch: unknown) =>
    jsonRequest<{ project: ProjectDto }>(`/api/projects/${encodeURIComponent(id)}`, 'PATCH', patch),
  deleteProject: (id: string) =>
    jsonRequest<{ ok: boolean }>(`/api/projects/${encodeURIComponent(id)}`, 'DELETE'),
  setProjectFavorite: (id: string, favorite: boolean) =>
    jsonRequest<{ project: ProjectDto }>(`/api/projects/${encodeURIComponent(id)}/favorite`, 'POST', {
      favorite,
    }),
  getProjectPermissions: (id: string) =>
    request<{ permissions: ProjectPermissionsDto }>(
      `/api/projects/${encodeURIComponent(id)}/permissions`,
    ),
  updateProjectPermissions: (id: string, permissions: Partial<PermissionMap>) =>
    jsonRequest<{ permissions: ProjectPermissionsDto }>(
      `/api/projects/${encodeURIComponent(id)}/permissions`,
      'PUT',
      { permissions },
    ),
  getIgnoreFiles: (id: string) =>
    request<{ files: ProjectIgnoreFileDto[] }>(
      `/api/projects/${encodeURIComponent(id)}/ignore-files`,
    ),
  updateIgnoreFile: (
    id: string,
    payload: { path: ProjectIgnoreFilePath; content: string },
  ) =>
    jsonRequest<{ file: ProjectIgnoreFileDto }>(
      `/api/projects/${encodeURIComponent(id)}/ignore-files`,
      'PUT',
      payload,
    ),
  getInstructionFiles: (id: string) =>
    request<{ files: ProjectInstructionFileDto[] }>(
      `/api/projects/${encodeURIComponent(id)}/instruction-files`,
    ),
  updateInstructionFile: (
    id: string,
    payload: { path: ProjectInstructionFilePath; content: string },
  ) =>
    jsonRequest<{ file: ProjectInstructionFileDto }>(
      `/api/projects/${encodeURIComponent(id)}/instruction-files`,
      'PUT',
      payload,
    ),
  listAgentRuns: (id: string) =>
    request<{ runs: AgentRunHistoryDto[] }>(
      `/api/projects/${encodeURIComponent(id)}/agent-runs`,
    ),
  exportProjectZip: (id: string) =>
    request<Blob>(`/api/projects/${encodeURIComponent(id)}/export-zip`, {}, true),
  tree: (
    id: string,
    params: { path?: string; depth?: number; showIgnored?: boolean } = {},
  ) =>
    request<FileTreeResponse>(
      `/api/projects/${encodeURIComponent(id)}/tree${queryString(params)}`,
    ),
  readFile: (id: string, path: string) =>
    request<FileReadResponse>(
      `/api/projects/${encodeURIComponent(id)}/file${queryString({ path })}`,
    ),
  writeFile: (id: string, path: string, content: string) =>
    jsonRequest<{ path: string; created: boolean; size: number; modifiedAt: number }>(
      `/api/projects/${encodeURIComponent(id)}/file`,
      'PUT',
      { path, content },
    ),
  createEntry: (id: string, payload: { path: string; content?: string; directory?: boolean }) =>
    jsonRequest<unknown>(`/api/projects/${encodeURIComponent(id)}/files`, 'POST', payload),
  moveEntry: (id: string, payload: { from: string; to: string; copy?: boolean }) =>
    jsonRequest<unknown>(`/api/projects/${encodeURIComponent(id)}/files/move`, 'POST', payload),
  deleteEntry: (id: string, path: string) =>
    jsonRequest<unknown>(`/api/projects/${encodeURIComponent(id)}/files/delete`, 'POST', { path }),
  fileInfo: (id: string, path: string) =>
    request<FileInfoResponse>(
      `/api/projects/${encodeURIComponent(id)}/file-info${queryString({ path })}`,
    ),
  uploadFile: (id: string, path: string, data: ArrayBuffer) =>
    request<unknown>(
      `/api/projects/${encodeURIComponent(id)}/files/upload${queryString({ path })}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: data,
      },
    ),
  downloadFile: (id: string, path: string) =>
    request<Blob>(
      `/api/projects/${encodeURIComponent(id)}/files/download${queryString({ path })}`,
      {},
      true,
    ),
  rawFileUrl: (id: string, path: string, inline = false) =>
    `/api/projects/${encodeURIComponent(id)}/files/download${queryString({ path, inline: inline ? 1 : undefined })}`,
  searchFiles: (
    id: string,
    params: { pattern: string; path?: string; maxResults?: number },
  ) =>
    request<SearchFilesResponse>(
      `/api/projects/${encodeURIComponent(id)}/search/files${queryString(params)}`,
    ),
  searchContent: (
    id: string,
    params: {
      pattern: string;
      path?: string;
      regex?: boolean;
      caseSensitive?: boolean;
      maxResults?: number;
    },
  ) =>
    request<SearchContentResponse>(
      `/api/projects/${encodeURIComponent(id)}/search/content${queryString(params)}`,
    ),
  previewReplaceContent: (
    id: string,
    params: {
      pattern: string;
      replacement: string;
      path?: string;
      regex?: boolean;
      caseSensitive?: boolean;
    },
  ) =>
    jsonRequest<SearchReplacePreviewDto>(
      `/api/projects/${encodeURIComponent(id)}/search/replace/preview`,
      'POST',
      params,
    ),
  replaceContent: (
    id: string,
    params: {
      pattern: string;
      replacement: string;
      path?: string;
      regex?: boolean;
      caseSensitive?: boolean;
    },
  ) =>
    jsonRequest<SearchReplaceResultDto>(
      `/api/projects/${encodeURIComponent(id)}/search/replace`,
      'POST',
      params,
    ),
  inspectDependencies: (id: string) =>
    request<InspectDependenciesResponse>(`/api/projects/${encodeURIComponent(id)}/dependencies`),
  gitStatus: (id: string) =>
    request<GitStatusDto>(`/api/projects/${encodeURIComponent(id)}/git/status`),
  gitDiff: (id: string, params: { path?: string; staged?: boolean } = {}) =>
    request<GitDiffResponse>(`/api/projects/${encodeURIComponent(id)}/git/diff${queryString(params)}`),
  gitLog: (id: string, params: { limit?: number; path?: string } = {}) =>
    request<GitLogResponse>(`/api/projects/${encodeURIComponent(id)}/git/log${queryString(params)}`),
  gitShow: (id: string, ref?: string) =>
    request<GitShowResponse>(`/api/projects/${encodeURIComponent(id)}/git/show${queryString({ ref })}`),
  gitCommitFiles: (id: string, ref: string) =>
    request<{ files: GitCommitFileDto[]; truncated: boolean }>(
      `/api/projects/${encodeURIComponent(id)}/git/commit-files${queryString({ ref })}`,
    ),
  gitReadCommitFile: (id: string, ref: string, path: string) =>
    request<GitCommitFileContentDto>(
      `/api/projects/${encodeURIComponent(id)}/git/commit-file${queryString({ ref, path })}`,
    ),
  gitRestoreFile: (id: string, ref: string, path: string) =>
    jsonRequest<{ path: string; restoredFrom: string; content: string }>(
      `/api/projects/${encodeURIComponent(id)}/git/restore-file`,
      'POST',
      { ref, path },
    ),
  gitBranches: (id: string) =>
    request<GitBranchesResponse>(`/api/projects/${encodeURIComponent(id)}/git/branches`),
  gitInit: (id: string) =>
    jsonRequest<GitStatusDto>(`/api/projects/${encodeURIComponent(id)}/git/init`, 'POST', {}),
  gitAdd: (id: string, paths: string[]) =>
    jsonRequest<{ staged: string[] }>(`/api/projects/${encodeURIComponent(id)}/git/add`, 'POST', {
      paths,
    }),
  gitUnstage: (id: string, paths: string[]) =>
    jsonRequest<{ unstaged: string[] }>(
      `/api/projects/${encodeURIComponent(id)}/git/unstage`,
      'POST',
      { paths },
    ),
  gitCommit: (id: string, message: string) =>
    jsonRequest<{ hash: string; subject: string }>(
      `/api/projects/${encodeURIComponent(id)}/git/commit`,
      'POST',
      { message },
    ),
  generateCommitMessage: (id: string) =>
    jsonRequest<GitCommitMessageDto>(
      `/api/projects/${encodeURIComponent(id)}/git/commit-message`,
      'POST',
      {},
    ),
  gitPush: (id: string) =>
    jsonRequest<GitPushResultDto>(
      `/api/projects/${encodeURIComponent(id)}/git/push`,
      'POST',
      {},
    ),
  gitPull: (id: string) =>
    jsonRequest<GitPullResultDto>(
      `/api/projects/${encodeURIComponent(id)}/git/pull`,
      'POST',
      {},
    ),
  gitBranch: (
    id: string,
    payload: { action: 'list' | 'create' | 'switch' | 'delete'; name?: string },
  ) =>
    jsonRequest<{ branch?: string; branches?: GitBranchDto[] }>(
      `/api/projects/${encodeURIComponent(id)}/git/branch`,
      'POST',
      payload,
    ),
  listCheckpoints: (id: string) =>
    request<{ checkpoints: CheckpointDto[] }>(`/api/projects/${encodeURIComponent(id)}/checkpoints`),
  createCheckpoint: (id: string, label?: string) =>
    jsonRequest<{ checkpoint: CheckpointDto }>(
      `/api/projects/${encodeURIComponent(id)}/checkpoints`,
      'POST',
      label ? { label } : {},
    ),
  restoreCheckpoint: (id: string, checkpointId: string, paths?: string[]) =>
    jsonRequest<CheckpointRestoreResponse>(
      `/api/projects/${encodeURIComponent(id)}/checkpoints/${encodeURIComponent(checkpointId)}/restore`,
      'POST',
      paths === undefined ? {} : { paths },
    ),
  previewCheckpoint: (id: string, checkpointId: string) =>
    request<CheckpointPreviewResponse>(
      `/api/projects/${encodeURIComponent(id)}/checkpoints/${encodeURIComponent(checkpointId)}/preview`,
    ),

  listChats: (
    params: { q?: string; projectId?: string; limit?: number } = {},
  ) => request<{ chats: ChatSummaryDto[] }>(`/api/chats${queryString(params)}`),
  createChat: (payload: {
    projectId?: string | null;
    title?: string;
    mode?: string;
    modelId?: string | null;
    pinned?: boolean;
  }) => jsonRequest<{ chat: ChatSummaryDto }>('/api/chats', 'POST', payload),
  getChat: (id: string) => request<ChatDetailsDto>(`/api/chats/${encodeURIComponent(id)}`),
  updateChat: (id: string, patch: unknown) =>
    jsonRequest<{ chat: ChatSummaryDto }>(`/api/chats/${encodeURIComponent(id)}`, 'PATCH', patch),
  deleteChat: (id: string) =>
    jsonRequest<{ ok: boolean }>(`/api/chats/${encodeURIComponent(id)}`, 'DELETE'),
  clearChat: (id: string) =>
    jsonRequest<{ chat: ChatSummaryDto }>(`/api/chats/${encodeURIComponent(id)}/clear`, 'POST', {}),
  duplicateChat: (id: string, branch = false) =>
    jsonRequest<{ chat: ChatSummaryDto }>(
      `/api/chats/${encodeURIComponent(id)}/duplicate`,
      'POST',
      { branch },
    ),
  sendMessage: (
    id: string,
    payload: {
      content: string;
      attachments: ChatAttachment[];
      selectionContext?: { path: string; text: string };
    },
  ) => jsonRequest<{ messageId: string; runId: string }>(`/api/chats/${encodeURIComponent(id)}/messages`, 'POST', payload),
  stopChat: (id: string) =>
    jsonRequest<{ ok: boolean }>(`/api/chats/${encodeURIComponent(id)}/stop`, 'POST', {}),
  resumeChat: (id: string) =>
    jsonRequest<{ ok: boolean }>(`/api/chats/${encodeURIComponent(id)}/resume`, 'POST', {}),
  regenerateChat: (id: string) =>
    jsonRequest<{ runId: string }>(`/api/chats/${encodeURIComponent(id)}/regenerate`, 'POST', {}),
  compactChat: (id: string) =>
    jsonRequest<ChatCompactResult>(`/api/chats/${encodeURIComponent(id)}/compact`, 'POST', {}),
  approveToolCall: (id: string, toolCallId: string, decision: 'approve' | 'deny') =>
    jsonRequest<unknown>(
      `/api/chats/${encodeURIComponent(id)}/approvals/${encodeURIComponent(toolCallId)}`,
      'POST',
      { decision },
    ),
  approveAll: (id: string, decision: 'approve' | 'deny') =>
    jsonRequest<{ count: number }>(`/api/chats/${encodeURIComponent(id)}/approvals`, 'POST', {
      decision,
    }),
  exportChat: (id: string, format: 'md' | 'json' = 'md') =>
    request<Blob>(`/api/chats/${encodeURIComponent(id)}/export${queryString({ format })}`, {}, true),

  usageDashboard: (
    range: UsageRange,
    filters: { projectId?: string; providerId?: string; modelId?: string } = {},
    offset = 0,
  ) =>
    request<UsageDashboardDto>(
      `/api/usage${queryString({
        range,
        offset: offset > 0 ? offset : undefined,
        ...filters,
      })}`,
    ),
  usageMonthly: () => request<MonthlyUsageDto>('/api/usage/monthly'),
  exportUsage: (
    range: UsageRange,
    format: 'csv' | 'json',
    filters: { projectId?: string; providerId?: string; modelId?: string } = {},
    offset = 0,
  ) =>
    request<Blob>(
      `/api/usage/export${queryString({
        range,
        format,
        offset: offset > 0 ? offset : undefined,
        ...filters,
      })}`,
      {},
      true,
    ),
};

export function eventStreamUrl(chatId: string): string {
  return `/api/chats/${encodeURIComponent(chatId)}/events`;
}

export function terminalWebSocketUrl(projectId: string, terminalId: string, since = 0): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws/terminal${queryString({ projectId, terminalId, since })}`;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
