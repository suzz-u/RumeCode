import { RUNNER_HEADER, type ProviderQuotaInfo, type SearchReplacePreviewDto, type SearchReplaceResultDto } from '@rumecode/shared';
import { ApiError } from './errors';

export interface RunnerFileNode {
  name: string;
  path: string;
  type: 'file' | 'directory' | 'symlink';
  size?: number;
  modifiedAt?: number;
  children?: RunnerFileNode[];
  truncated?: boolean;
}

export interface RunnerFileReadResult {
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

export interface RunnerFileInfo {
  path: string;
  type: 'file' | 'directory' | 'symlink' | 'other';
  exists: boolean;
  size?: number;
  modifiedAt?: number;
  mode?: number;
  linkTarget?: string;
}

export interface RunnerWriteResult {
  path: string;
  created: boolean;
  size: number;
  modifiedAt: number;
}

export interface RunnerCommandResult {
  commandId: string;
  command: string;
  cwd: string;
  status: 'running' | 'completed' | 'failed' | 'stopped' | 'timeout';
  exitCode: number | null;
  signal: string | null;
  output: string;
  truncated: boolean;
  durationMs: number;
  startedAt: number;
  finishedAt: number;
  background: boolean;
  timedOut: boolean;
}

export interface RunnerDetectedCommand {
  command: string | null;
  source: string | null;
  packageManager: string | null;
  note: string | null;
}

export interface RunnerGitStatus {
  isRepo: boolean;
  branch: string | null;
  detached: boolean;
  initial: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
  unpushed: number;
  changes: Array<{
    path: string;
    oldPath?: string;
    status: string;
    staged: boolean;
    unstaged: boolean;
    untracked: boolean;
    conflicted: boolean;
  }>;
}

export interface RunnerGitDiff {
  diff: string;
  truncated: boolean;
}

export interface RunnerGitLog {
  commits: Array<{ hash: string; author: string; date: string; subject: string }>;
}

export interface RunnerGitShow {
  output: string;
  truncated: boolean;
}

export interface RunnerGitBranchList {
  branches: Array<{ name: string; current: boolean; hash: string }>;
}

export interface RunnerSearchFiles {
  matches: Array<{ path: string; type: string; size?: number; modifiedAt?: number }>;
  truncated: boolean;
}

export interface RunnerSearchContent {
  matches: Array<{ path: string; line: number; text: string }>;
  truncated: boolean;
}

export interface RunnerCheckpointRestore {
  restoredFiles: number;
  conflicts: Array<{ path: string; reason: string }>;
}

export interface RunnerCheckpointPreview {
  checkpointId: string;
  kind: 'snapshot' | 'changes' | 'empty';
  hasChanges: boolean;
  filesToRestore: number;
  files: Array<{
    path: string;
    change: 'added' | 'modified' | 'deleted';
    conflict: boolean;
    reason: string | null;
  }>;
  conflicts: Array<{ path: string; reason: string }>;
}

export interface RunnerCheckpointSnapshot {
  id: string;
  createdAt: number;
  fileCount: number;
  totalBytes: number;
}

export interface RunnerInspectDependencies {
  manifests: unknown[];
  lockfiles: Array<{ file: string; size: number }>;
  installed: Record<string, boolean>;
  notes: string[];
}

export interface RunnerProcessList {
  processes: Array<{
    commandId: string;
    command: string;
    cwd: string;
    status: string;
    exitCode: number | null;
    signal: string | null;
    background: boolean;
    startedAt: number;
    finishedAt: number | null;
    durationMs: number | null;
  }>;
}

type QueryValue = string | number | boolean | undefined | null;

function withQuery(pathname: string, query?: Record<string, QueryValue>): string {
  if (!query) return pathname;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    params.set(key, String(value));
  }
  const suffix = params.toString();
  return suffix ? `${pathname}?${suffix}` : pathname;
}

function combineSignals(signal: AbortSignal | undefined, timeoutMs: number | undefined): AbortSignal | undefined {
  const signals: AbortSignal[] = [];
  if (signal) signals.push(signal);
  if (timeoutMs) signals.push(AbortSignal.timeout(timeoutMs));
  if (signals.length === 0) return undefined;
  if (signals.length === 1) return signals[0];
  return AbortSignal.any(signals);
}

export class RunnerClient {
  private readonly baseUrl: string;

  constructor(
    baseUrl: string,
    private readonly token: string,
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    return {
      [RUNNER_HEADER]: this.token,
      'user-agent': 'RumeCode-API/0.1.0-alpha',
      ...extra,
    };
  }

  private async request(
    pathname: string,
    init: RequestInit & { timeoutMs?: number } = {},
  ): Promise<Response> {
    const { timeoutMs, signal, ...fetchInit } = init;
    const combined = combineSignals(signal ?? undefined, timeoutMs);
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${pathname}`, {
        ...fetchInit,
        headers: this.headers(fetchInit.headers as Record<string, string> | undefined),
        signal: combined,
      });
    } catch (error) {
      if (combined?.aborted) {
        throw new ApiError(504, 'RUNNER_TIMEOUT', 'The execution runner did not respond in time.');
      }
      throw new ApiError(502, 'RUNNER_UNAVAILABLE', 'The execution runner is not reachable.');
    }
    if (!response.ok) {
      let code = 'RUNNER_ERROR';
      let message = `The execution runner returned HTTP ${response.status}.`;
      try {
        const payload = (await response.json()) as { error?: { code?: string; message?: string } };
        if (payload.error?.code) code = payload.error.code;
        if (payload.error?.message) message = payload.error.message;
      } catch {
        // Keep the generic message.
      }
      const apiStatus = response.status >= 500 && response.status !== 503 ? 502 : response.status;
      throw new ApiError(apiStatus, code, message);
    }
    return response;
  }

  private async requestJson<T>(
    pathname: string,
    init: RequestInit & { timeoutMs?: number } = {},
  ): Promise<T> {
    const response = await this.request(pathname, init);
    const text = await response.text();
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new ApiError(502, 'RUNNER_INVALID_RESPONSE', 'The execution runner returned invalid JSON.');
    }
  }

  private postJson<T>(
    pathname: string,
    body: unknown,
    options?: { timeoutMs?: number; signal?: AbortSignal },
  ): Promise<T> {
    return this.requestJson<T>(pathname, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      ...options,
    });
  }

  private getJson<T>(
    pathname: string,
    query?: Record<string, QueryValue>,
    options?: { timeoutMs?: number },
  ): Promise<T> {
    return this.requestJson<T>(withQuery(pathname, query), {
      method: 'GET',
      ...options,
    });
  }

  createProject(projectId: string): Promise<{ ok: boolean }> {
    return this.postJson('/projects', { projectId });
  }

  deleteProject(projectId: string): Promise<{ ok: boolean }> {
    return this.requestJson(`/projects/${encodeURIComponent(projectId)}`, {
      method: 'DELETE',
    });
  }

  cloneProject(projectId: string, url: string): Promise<RunnerGitStatus> {
    return this.postJson(
      `/projects/${encodeURIComponent(projectId)}/clone`,
      { url },
      { timeoutMs: 6 * 60 * 1000 },
    );
  }

  async importProjectZip(projectId: string, buffer: Buffer): Promise<{ files: number; directories: number; bytes: number }> {
    return this.requestJson(`/projects/${encodeURIComponent(projectId)}/import-zip`, {
      method: 'POST',
      headers: { 'content-type': 'application/zip' },
      body: new Uint8Array(buffer),
      timeoutMs: 2 * 60 * 1000,
    });
  }

  async exportProjectZip(projectId: string): Promise<Buffer> {
    const response = await this.request(`/projects/${encodeURIComponent(projectId)}/export-zip`, {
      method: 'GET',
      timeoutMs: 2 * 60 * 1000,
    });
    return Buffer.from(await response.arrayBuffer());
  }

  listDirectory(
    projectId: string,
    input: { path?: string; depth?: number; mode: 'ai' | 'user'; showIgnored?: boolean },
  ): Promise<{ path: string; entries: RunnerFileNode[]; truncated: boolean }> {
    return this.getJson(`/projects/${encodeURIComponent(projectId)}/tree`, {
      path: input.path,
      depth: input.depth,
      mode: input.mode,
      showIgnored: input.showIgnored ? '1' : undefined,
    });
  }

  readFile(
    projectId: string,
    input: { path: string; mode: 'ai' | 'user'; startLine?: number; lineCount?: number },
  ): Promise<RunnerFileReadResult> {
    return this.getJson(`/projects/${encodeURIComponent(projectId)}/file`, {
      path: input.path,
      mode: input.mode,
      startLine: input.startLine,
      lineCount: input.lineCount,
    });
  }

  async readRawFile(projectId: string, path: string): Promise<Buffer> {
    const response = await this.request(
      withQuery(`/projects/${encodeURIComponent(projectId)}/raw-file`, { path }),
      { method: 'GET', timeoutMs: 120_000 },
    );
    return Buffer.from(await response.arrayBuffer());
  }

  readMultipleFiles(
    projectId: string,
    input: { paths: string[]; mode: 'ai' | 'user' },
  ): Promise<Array<{ path: string; ok: boolean; file?: RunnerFileReadResult; error?: string; code?: string }>> {
    return this.postJson(`/projects/${encodeURIComponent(projectId)}/files/read-multiple`, input);
  }

  getFileInfo(
    projectId: string,
    input: { path: string; mode: 'ai' | 'user' },
  ): Promise<RunnerFileInfo> {
    return this.getJson(`/projects/${encodeURIComponent(projectId)}/file-info`, input);
  }

  writeFile(
    projectId: string,
    input: {
      path: string;
      content: string;
      mode: 'ai' | 'user';
      overwrite: boolean;
      checkpointId?: string | null;
    },
  ): Promise<RunnerWriteResult> {
    return this.requestJson(`/projects/${encodeURIComponent(projectId)}/file`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
  }

  async uploadFile(
    projectId: string,
    path: string,
    data: Buffer,
  ): Promise<RunnerWriteResult> {
    return this.requestJson(
      withQuery(`/projects/${encodeURIComponent(projectId)}/file/upload`, { path }),
      {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: new Uint8Array(data),
        timeoutMs: 120_000,
      },
    );
  }

  editFile(
    projectId: string,
    input: {
      path: string;
      oldString: string;
      newString: string;
      replaceAll: boolean;
      mode: 'ai' | 'user';
      checkpointId?: string | null;
    },
  ): Promise<RunnerWriteResult & { replacements: number }> {
    return this.postJson(`/projects/${encodeURIComponent(projectId)}/file/edit`, input);
  }

  deleteFile(
    projectId: string,
    input: {
      path: string;
      recursive: boolean;
      mode: 'ai' | 'user';
      checkpointId?: string | null;
    },
  ): Promise<{ path: string; recursive: boolean }> {
    return this.postJson(`/projects/${encodeURIComponent(projectId)}/file/delete`, input);
  }

  moveFile(
    projectId: string,
    input: {
      from: string;
      to: string;
      mode: 'ai' | 'user';
      checkpointId?: string | null;
    },
  ): Promise<{ path: string; from: string; to: string }> {
    return this.postJson(`/projects/${encodeURIComponent(projectId)}/file/move`, input);
  }

  copyFile(
    projectId: string,
    input: {
      source: string;
      destination: string;
      mode: 'ai' | 'user';
      checkpointId?: string | null;
    },
  ): Promise<{ path: string; from: string; to: string; copied: boolean; recursive: boolean }> {
    return this.postJson(`/projects/${encodeURIComponent(projectId)}/file/copy`, input);
  }

  createDirectory(
    projectId: string,
    input: { path: string; mode: 'ai' | 'user'; checkpointId?: string | null },
  ): Promise<{ path: string; created: boolean }> {
    return this.postJson(`/projects/${encodeURIComponent(projectId)}/file/mkdir`, input);
  }

  applyPatch(
    projectId: string,
    input: { patch: string; mode: 'ai' | 'user'; checkpointId?: string | null },
  ): Promise<{ changedFiles: number; changedPaths: string[] }> {
    return this.postJson(`/projects/${encodeURIComponent(projectId)}/file/apply-patch`, input);
  }

  searchFiles(
    projectId: string,
    input: { pattern: string; path?: string; mode: 'ai' | 'user'; maxResults?: number },
  ): Promise<RunnerSearchFiles> {
    return this.postJson(`/projects/${encodeURIComponent(projectId)}/search-files`, input);
  }

  searchContent(
    projectId: string,
    input: {
      pattern: string;
      path?: string;
      regex?: boolean;
      caseSensitive?: boolean;
      mode: 'ai' | 'user';
      maxResults?: number;
    },
  ): Promise<RunnerSearchContent> {
    return this.postJson(`/projects/${encodeURIComponent(projectId)}/search-content`, input);
  }

  previewReplaceContent(
    projectId: string,
    input: {
      pattern: string;
      replacement: string;
      path?: string;
      regex?: boolean;
      caseSensitive?: boolean;
      mode: 'ai' | 'user';
    },
  ): Promise<SearchReplacePreviewDto> {
    return this.postJson(
      `/projects/${encodeURIComponent(projectId)}/search-replace/preview`,
      input,
    );
  }

  replaceContent(
    projectId: string,
    input: {
      pattern: string;
      replacement: string;
      path?: string;
      regex?: boolean;
      caseSensitive?: boolean;
      mode: 'ai' | 'user';
    },
  ): Promise<SearchReplaceResultDto> {
    return this.postJson(`/projects/${encodeURIComponent(projectId)}/search-replace`, input);
  }

  inspectDependencies(projectId: string): Promise<RunnerInspectDependencies> {
    return this.getJson(`/projects/${encodeURIComponent(projectId)}/dependencies`, { mode: 'ai' });
  }

  detectCommand(
    projectId: string,
    kind: 'test' | 'build' | 'lint' | 'diagnostics',
  ): Promise<RunnerDetectedCommand> {
    return this.getJson(`/projects/${encodeURIComponent(projectId)}/detect-command`, { kind });
  }

  executeCommand(
    projectId: string,
    input: { command: string; cwd?: string; timeoutMs?: number; background?: boolean },
    signal?: AbortSignal,
  ): Promise<RunnerCommandResult> {
    return this.postJson(`/projects/${encodeURIComponent(projectId)}/commands/execute`, input, {
      signal,
    });
  }

  getCommandOutput(
    projectId: string,
    commandId: string,
    tailLines?: number,
  ): Promise<{ commandId: string; output: string; truncated: boolean; status: string; exitCode: number | null }> {
    return this.getJson(
      `/projects/${encodeURIComponent(projectId)}/commands/${encodeURIComponent(commandId)}/output`,
      { tailLines },
    );
  }

  getCommandExitCode(
    projectId: string,
    commandId: string,
  ): Promise<{ commandId: string; status: string; exitCode: number | null; signal: string | null; durationMs: number | null }> {
    return this.getJson(
      `/projects/${encodeURIComponent(projectId)}/commands/${encodeURIComponent(commandId)}/exit-code`,
    );
  }

  stopCommand(
    projectId: string,
    commandId: string,
  ): Promise<{ commandId: string; status: string; exitCode: number | null }> {
    return this.postJson(
      `/projects/${encodeURIComponent(projectId)}/commands/${encodeURIComponent(commandId)}/stop`,
      {},
    );
  }

  listProcesses(projectId: string): Promise<RunnerProcessList> {
    return this.getJson(`/projects/${encodeURIComponent(projectId)}/processes`);
  }

  gitStatus(projectId: string): Promise<RunnerGitStatus> {
    return this.getJson(`/projects/${encodeURIComponent(projectId)}/git/status`);
  }

  gitDiff(projectId: string, input: { path?: string; staged?: boolean }): Promise<RunnerGitDiff> {
    return this.getJson(`/projects/${encodeURIComponent(projectId)}/git/diff`, input);
  }

  gitLog(projectId: string, input: { limit?: number; path?: string }): Promise<RunnerGitLog> {
    return this.getJson(`/projects/${encodeURIComponent(projectId)}/git/log`, input);
  }

  gitShow(projectId: string, ref?: string): Promise<RunnerGitShow> {
    return this.getJson(`/projects/${encodeURIComponent(projectId)}/git/show`, { ref });
  }

  gitCommitFiles(projectId: string, ref?: string): Promise<{
    files: Array<{ path: string; change: 'A' | 'M' | 'D' | 'R' | 'T'; oldPath?: string }>;
    truncated: boolean;
  }> {
    return this.getJson(`/projects/${encodeURIComponent(projectId)}/git/commit-files`, { ref });
  }

  gitReadCommitFile(
    projectId: string,
    input: { ref?: string; path: string },
  ): Promise<{ path: string; content: string; binary: boolean; size: number }> {
    return this.getJson(`/projects/${encodeURIComponent(projectId)}/git/commit-file`, input);
  }

  gitInit(projectId: string): Promise<RunnerGitStatus> {
    return this.postJson(`/projects/${encodeURIComponent(projectId)}/git/init`, {});
  }

  gitAdd(projectId: string, paths: string[]): Promise<{ staged: string[] }> {
    return this.postJson(`/projects/${encodeURIComponent(projectId)}/git/add`, { paths });
  }

  gitUnstage(projectId: string, paths: string[]): Promise<{ unstaged: string[] }> {
    return this.postJson(`/projects/${encodeURIComponent(projectId)}/git/unstage`, { paths });
  }

  gitCommit(projectId: string, message: string): Promise<{ hash: string; subject: string }> {
    return this.postJson(`/projects/${encodeURIComponent(projectId)}/git/commit`, { message });
  }

  gitPush(
    projectId: string,
  ): Promise<{ branch: string; pushed: number; upstream: string }> {
    return this.postJson(
      `/projects/${encodeURIComponent(projectId)}/git/push`,
      {},
      { timeoutMs: 6 * 60 * 1000 },
    );
  }

  gitPull(
    projectId: string,
  ): Promise<{ branch: string; pulled: number; upstream: string }> {
    return this.postJson(
      `/projects/${encodeURIComponent(projectId)}/git/pull`,
      {},
      { timeoutMs: 6 * 60 * 1000 },
    );
  }

  gitBranches(projectId: string): Promise<RunnerGitBranchList> {
    return this.getJson(`/projects/${encodeURIComponent(projectId)}/git/branches`);
  }

  gitBranch(projectId: string, input: { action: 'create' | 'switch' | 'delete' | 'list'; name?: string }): Promise<{ branch?: string; branches?: Array<{ name: string; current: boolean; hash: string }> }> {
    return this.postJson(`/projects/${encodeURIComponent(projectId)}/git/branch`, input);
  }

  restoreCheckpoint(
    projectId: string,
    checkpointId: string,
    paths?: string[],
  ): Promise<RunnerCheckpointRestore> {
    return this.postJson(
      `/projects/${encodeURIComponent(projectId)}/checkpoints/${encodeURIComponent(checkpointId)}/restore`,
      paths === undefined ? {} : { paths },
    );
  }

  previewCheckpoint(projectId: string, checkpointId: string): Promise<RunnerCheckpointPreview> {
    return this.getJson(
      `/projects/${encodeURIComponent(projectId)}/checkpoints/${encodeURIComponent(checkpointId)}/preview`,
    );
  }

  createCheckpointSnapshot(
    projectId: string,
    checkpointId: string,
  ): Promise<RunnerCheckpointSnapshot> {
    return this.postJson(
      `/projects/${encodeURIComponent(projectId)}/checkpoints/${encodeURIComponent(checkpointId)}/snapshot`,
      {},
      { timeoutMs: 120_000 },
    );
  }

  terminalWebSocketUrl(
    projectId: string,
    cwd?: string,
    terminalId?: string,
    since?: number,
  ): string {
    const url = new URL(this.baseUrl);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.pathname = `/projects/${encodeURIComponent(projectId)}/terminal`;
    url.search = '';
    if (cwd) url.searchParams.set('cwd', cwd);
    if (terminalId) url.searchParams.set('terminalId', terminalId);
    if (since !== undefined) url.searchParams.set('since', String(since));
    return url.toString();
  }

  websocketHeaders(): Record<string, string> {
    return { [RUNNER_HEADER]: this.token };
  }
}
