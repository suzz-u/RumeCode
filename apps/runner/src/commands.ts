import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import { createId, LIMITS } from '@rumecode/shared';
import { resolveWorkspacePath } from '@rumecode/security';
import { RunnerError, isNodeError } from './errors';
import { ensureProjectDirectory, validateProjectId } from './workspace';
import { BWRAP_PATH, buildSandboxArgs } from './sandbox';

type CommandStatus = 'running' | 'completed' | 'failed' | 'stopped' | 'timeout';

interface CommandRecord {
  id: string;
  projectId: string;
  command: string;
  cwd: string;
  child: ChildProcess;
  output: string;
  truncated: boolean;
  status: CommandStatus;
  exitCode: number | null;
  signal: string | null;
  startedAt: number;
  finishedAt: number | null;
  durationMs: number | null;
  timeoutMs: number;
  background: boolean;
  timer: NodeJS.Timeout | null;
  killTimer: NodeJS.Timeout | null;
  done: Promise<CommandResult>;
  resolveDone: (result: CommandResult) => void;
}

export interface CommandResult {
  commandId: string;
  command: string;
  cwd: string;
  status: CommandStatus;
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

export interface CommandInfo {
  commandId: string;
  command: string;
  cwd: string;
  status: CommandStatus;
  exitCode: number | null;
  signal: string | null;
  background: boolean;
  startedAt: number;
  finishedAt: number | null;
  durationMs: number | null;
}

function commandEnvironment(): NodeJS.ProcessEnv {
  return {
    PATH:
      process.env.PATH ??
      '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
    HOME: '/tmp',
    TMPDIR: '/tmp',
    LANG: process.env.LANG ?? 'C.UTF-8',
    LC_ALL: process.env.LC_ALL ?? 'C.UTF-8',
    TERM: 'dumb',
    CI: 'true',
    XDG_CACHE_HOME: '/tmp/rumecode-cache',
    npm_config_cache: '/tmp/rumecode-npm-cache',
    PNPM_HOME: '/tmp/rumecode-pnpm-home',
  };
}

function appendOutput(record: CommandRecord, chunk: Buffer | string): void {
  const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
  if (!text) return;
  const remaining = LIMITS.commandOutputBytes - Buffer.byteLength(record.output, 'utf8');
  if (remaining <= 0) {
    record.truncated = true;
    return;
  }
  if (Buffer.byteLength(text, 'utf8') > remaining) {
    record.truncated = true;
    const truncated = Buffer.from(text, 'utf8').subarray(0, remaining).toString('utf8');
    record.output += truncated;
  } else {
    record.output += text;
  }
}

function killProcessGroup(record: CommandRecord, signal: NodeJS.Signals): void {
  const pid = record.child.pid;
  if (!pid) return;
  try {
    process.kill(-pid, signal);
  } catch (error) {
    if (isNodeError(error, 'ESRCH')) return;
    try {
      record.child.kill(signal);
    } catch {
      // The process may have already exited.
    }
  }
}

function snapshot(record: CommandRecord): CommandResult {
  return {
    commandId: record.id,
    command: record.command,
    cwd: record.cwd,
    status: record.status,
    exitCode: record.exitCode,
    signal: record.signal,
    output: record.output,
    truncated: record.truncated,
    durationMs: record.durationMs ?? Date.now() - record.startedAt,
    startedAt: record.startedAt,
    finishedAt: record.finishedAt ?? Date.now(),
    background: record.background,
    timedOut: record.status === 'timeout',
  };
}

export class CommandManager {
  private readonly records = new Map<string, CommandRecord>();

  constructor(
    private readonly workspaceRoot: string,
    private readonly tokenFile: string,
    private readonly sandboxAvailable: boolean,
  ) {}

  private pruneOldRecords(): void {
    const cutoff = Date.now() - 60 * 60 * 1000;
    for (const [id, record] of this.records.entries()) {
      if (record.status !== 'running' && (record.finishedAt ?? 0) < cutoff) {
        this.records.delete(id);
      }
    }
  }

  private activeCount(projectId: string): number {
    let count = 0;
    for (const record of this.records.values()) {
      if (record.projectId === projectId && record.status === 'running') count += 1;
    }
    return count;
  }

  private finish(
    record: CommandRecord,
    status: CommandStatus,
    exitCode: number | null,
    signal: string | null,
  ): void {
    if (record.status !== 'running' && record.finishedAt !== null) return;
    if (record.status === 'running') record.status = status;
    record.exitCode = exitCode;
    record.signal = signal;
    record.finishedAt = Date.now();
    record.durationMs = record.finishedAt - record.startedAt;
    if (record.timer) clearTimeout(record.timer);
    if (record.killTimer) clearTimeout(record.killTimer);
    record.timer = null;
    record.killTimer = null;
    record.resolveDone(snapshot(record));
  }

  private stopRecord(record: CommandRecord, reason: 'stopped' | 'timeout'): void {
    if (record.status !== 'running') return;
    record.status = reason;
    killProcessGroup(record, 'SIGTERM');
    record.killTimer = setTimeout(() => {
      if (record.finishedAt === null) killProcessGroup(record, 'SIGKILL');
    }, 2500);
  }

  async execute(
    projectId: string,
    input: {
      command: string;
      cwd?: string;
      timeoutMs?: number;
      background?: boolean;
    },
    signal?: AbortSignal,
  ): Promise<CommandResult> {
    this.pruneOldRecords();
    if (!this.sandboxAvailable) {
      throw new RunnerError(
        503,
        'SANDBOX_UNAVAILABLE',
        'The project execution sandbox is unavailable. Commands are not run directly on the host.',
      );
    }
    const projectRoot = await ensureProjectDirectory(this.workspaceRoot, validateProjectId(projectId));
    if (!input.command.trim()) throw new RunnerError(400, 'EMPTY_COMMAND', 'The command is empty.');
    if (input.command.length > 20_000) {
      throw new RunnerError(400, 'COMMAND_TOO_LONG', 'The command is too long.');
    }
    if (this.activeCount(projectId) >= 24) {
      throw new RunnerError(429, 'TOO_MANY_COMMANDS', 'Too many commands are running in this project.');
    }
    const cwdRelative = input.cwd ?? '';
    const resolved = await resolveWorkspacePath(projectRoot, cwdRelative, {
      followFinalSymlink: true,
      mustExist: true,
      allowRoot: true,
    });
    const stat = await fs.stat(resolved.absolutePath);
    if (!stat.isDirectory()) throw new RunnerError(400, 'NOT_A_DIRECTORY', 'Command cwd is not a directory.');
    const timeoutMs = Math.max(
      1000,
      Math.min(LIMITS.commandMaxTimeoutMs, input.timeoutMs ?? LIMITS.commandTimeoutMs),
    );
    await fs.mkdir('/tmp/rumecode-home', { recursive: true, mode: 0o700 }).catch(() => undefined);

    const id = createId('cmd');
    let resolveDone!: (result: CommandResult) => void;
    const done = new Promise<CommandResult>((resolve) => {
      resolveDone = resolve;
    });

    const sandboxArgs = buildSandboxArgs({
      projectRoot: resolved.realRoot,
      cwdRelative: resolved.relativePath,
      command: ['/bin/sh', '-lc', input.command],
      workspaceRoot: this.workspaceRoot,
      secretPaths: [this.tokenFile, '/runner-secret/token'],
    });
    const child = spawn(BWRAP_PATH, sandboxArgs, {
      cwd: resolved.realRoot,
      env: commandEnvironment(),
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const record: CommandRecord = {
      id,
      projectId,
      command: input.command,
      cwd: cwdRelative,
      child,
      output: '',
      truncated: false,
      status: 'running',
      exitCode: null,
      signal: null,
      startedAt: Date.now(),
      finishedAt: null,
      durationMs: null,
      timeoutMs,
      background: input.background ?? false,
      timer: null,
      killTimer: null,
      done,
      resolveDone,
    };
    this.records.set(id, record);

    child.stdout?.on('data', (chunk: Buffer) => appendOutput(record, chunk));
    child.stderr?.on('data', (chunk: Buffer) => appendOutput(record, chunk));
    child.on('error', (error) => {
      appendOutput(record, `\n[spawn error] ${error.message}\n`);
      if (record.status === 'running') record.status = 'failed';
      this.finish(record, 'failed', 127, null);
    });
    child.on('close', (code, signal) => {
      if (record.status === 'running') {
        record.status = code === 0 ? 'completed' : 'failed';
      }
      this.finish(record, record.status, code, signal);
    });

    record.timer = setTimeout(() => {
      this.stopRecord(record, 'timeout');
    }, timeoutMs);

    const onAbort = () => {
      this.stopRecord(record, 'stopped');
    };
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    done.finally(() => {
      signal?.removeEventListener('abort', onAbort);
    }).catch(() => undefined);

    if (input.background) {
      return snapshot(record);
    }

    return done;
  }

  private getRecord(projectId: string, commandId: string): CommandRecord {
    validateProjectId(projectId);
    const record = this.records.get(commandId);
    if (!record || record.projectId !== projectId) {
      throw new RunnerError(404, 'COMMAND_NOT_FOUND', 'Command was not found');
    }
    return record;
  }

  getOutput(projectId: string, commandId: string, tailLines?: number): {
    commandId: string;
    output: string;
    truncated: boolean;
    status: CommandStatus;
    exitCode: number | null;
  } {
    const record = this.getRecord(projectId, commandId);
    let output = record.output;
    if (tailLines && tailLines > 0) {
      output = output.split('\n').slice(-tailLines).join('\n');
    }
    return {
      commandId,
      output,
      truncated: record.truncated,
      status: record.status,
      exitCode: record.exitCode,
    };
  }

  getExitCode(projectId: string, commandId: string): {
    commandId: string;
    status: CommandStatus;
    exitCode: number | null;
    signal: string | null;
    durationMs: number | null;
  } {
    const record = this.getRecord(projectId, commandId);
    return {
      commandId,
      status: record.status,
      exitCode: record.exitCode,
      signal: record.signal,
      durationMs: record.durationMs,
    };
  }

  stop(projectId: string, commandId: string): CommandInfo {
    const record = this.getRecord(projectId, commandId);
    this.stopRecord(record, 'stopped');
    return this.toInfo(record);
  }

  list(projectId: string): CommandInfo[] {
    validateProjectId(projectId);
    return [...this.records.values()]
      .filter((record) => record.projectId === projectId)
      .sort((left, right) => right.startedAt - left.startedAt)
      .slice(0, 50)
      .map((record) => this.toInfo(record));
  }

  private toInfo(record: CommandRecord): CommandInfo {
    return {
      commandId: record.id,
      command: record.command,
      cwd: record.cwd,
      status: record.status,
      exitCode: record.exitCode,
      signal: record.signal,
      background: record.background,
      startedAt: record.startedAt,
      finishedAt: record.finishedAt,
      durationMs: record.durationMs,
    };
  }

  async stopAll(): Promise<void> {
    for (const record of this.records.values()) {
      if (record.status === 'running') {
        this.stopRecord(record, 'stopped');
      }
    }
    await Promise.allSettled([...this.records.values()].map((record) => record.done));
  }
}
