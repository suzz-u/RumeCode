import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { LIMITS } from '@rumecode/shared';
import { normalizeWorkspacePath } from '@rumecode/security';
import { RunnerError } from './errors';
import {
  ensureProjectDirectory,
  initializeProjectConfig,
  projectDirectory,
  validateProjectId,
} from './workspace';
import { withProjectLock } from './lock';

const execFileAsync = promisify(execFile);

const MAX_GIT_OUTPUT = 200_000;

function gitEnvironment(projectRoot?: string): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH ?? '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
    HOME: '/tmp',
    LANG: process.env.LANG ?? 'C.UTF-8',
    LC_ALL: process.env.LC_ALL ?? 'C.UTF-8',
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_NOSYSTEM: '1',
    ...(projectRoot
      ? { GIT_CEILING_DIRECTORIES: path.dirname(projectRoot) }
      : {}),
  };
}

interface GitCommandResult {
  stdout: string;
  stderr: string;
}

function outputText(value: string | Buffer | undefined): string {
  if (value === undefined) return '';
  return Buffer.isBuffer(value) ? value.toString('utf8') : value;
}

async function runGit(
  cwd: string,
  args: string[],
  options: { timeoutMs?: number; maxOutput?: number; projectRoot?: string } = {},
): Promise<GitCommandResult> {
  try {
    const result = await execFileAsync('git', args, {
      cwd,
      env: gitEnvironment(options.projectRoot),
      timeout: options.timeoutMs ?? 60_000,
      maxBuffer: 8 * 1024 * 1024,
      encoding: 'utf8',
    });
    return { stdout: result.stdout, stderr: result.stderr };
  } catch (error) {
    const failed = error as Error & {
      stdout?: string | Buffer;
      stderr?: string | Buffer;
      code?: string | number;
      killed?: boolean;
      signal?: string;
    };
    const stderr = outputText(failed.stderr).trim();
    const stdout = outputText(failed.stdout).trim();
    const message =
      stderr ||
      stdout ||
      (failed.killed ? 'The Git command timed out.' : failed.message) ||
      'Git command failed.';
    const sanitized = message.replace(/(https?:\/\/)[^\s/@]+@/gi, '$1***@');
    throw new RunnerError(400, 'GIT_FAILED', sanitized.slice(0, 4000));
  }
}

async function isGitRepository(projectRoot: string): Promise<boolean> {
  try {
    const result = await runGit(projectRoot, ['rev-parse', '--show-toplevel'], {
      projectRoot,
    });
    const topLevel = result.stdout.trim();
    if (!topLevel) return false;
    const [realRoot, realTop] = await Promise.all([
      fs.realpath(projectRoot),
      fs.realpath(topLevel),
    ]);
    return realRoot === realTop;
  } catch {
    return false;
  }
}

async function requireGitRepository(projectRoot: string): Promise<void> {
  if (!(await isGitRepository(projectRoot))) {
    throw new RunnerError(400, 'NOT_A_GIT_REPO', 'This project is not a Git repository.');
  }
}

export interface GitChange {
  path: string;
  oldPath?: string;
  status: string;
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
  conflicted: boolean;
}

export interface GitStatusResult {
  isRepo: true;
  branch: string | null;
  detached: boolean;
  initial: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
  unpushed: number;
  changes: GitChange[];
}

export interface GitNotRepositoryResult {
  isRepo: false;
  branch: null;
  detached: false;
  initial: false;
  upstream: null;
  ahead: 0;
  behind: 0;
  unpushed: 0;
  changes: GitChange[];
}

function parseBranchHeader(header: string): {
  branch: string | null;
  detached: boolean;
  initial: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
} {
  const value = header.replace(/^##\s*/, '').trim();
  if (value === 'HEAD (no branch)') {
    return { branch: 'HEAD', detached: true, initial: false, upstream: null, ahead: 0, behind: 0 };
  }
  const noCommits = /^(?:No commits yet|Initial commit) on (.+)$/i.exec(value);
  if (noCommits) {
    return {
      branch: noCommits[1]!.trim(),
      detached: false,
      initial: true,
      upstream: null,
      ahead: 0,
      behind: 0,
    };
  }
  const bracket = /\[(.+)\]$/.exec(value);
  let ahead = 0;
  let behind = 0;
  if (bracket) {
    const aheadMatch = /ahead (\d+)/.exec(bracket[1]!);
    const behindMatch = /behind (\d+)/.exec(bracket[1]!);
    if (aheadMatch) ahead = Number(aheadMatch[1]);
    if (behindMatch) behind = Number(behindMatch[1]);
  }
  const withoutBracket = value.replace(/\s*\[.+\]$/, '');
  const [branchPart, upstreamPart] = withoutBracket.split('...');
  return {
    branch: branchPart?.trim() || null,
    detached: false,
    initial: false,
    upstream: upstreamPart?.trim() || null,
    ahead,
    behind,
  };
}

function parsePorcelain(statusOutput: string): {
  branchLine: string | null;
  changes: GitChange[];
} {
  const tokens = statusOutput.split('\0');
  let branchLine: string | null = null;
  let index = 0;
  if (tokens[0]?.startsWith('## ')) {
    branchLine = tokens[0];
    index = 1;
  }
  const changes: GitChange[] = [];
  while (index < tokens.length) {
    const token = tokens[index]!;
    index += 1;
    if (!token) continue;
    if (token.startsWith('## ')) {
      branchLine = token;
      continue;
    }
    if (token.length < 4) continue;
    const status = token.slice(0, 2);
    const changePath = token.slice(3);
    let oldPath: string | undefined;
    if (status.includes('R') || status.includes('C')) {
      oldPath = tokens[index];
      index += 1;
    }
    const untracked = status === '??';
    const conflicted = /^(DD|AU|UD|UA|DU|AA|UU)$/.test(status);
    changes.push({
      path: changePath,
      ...(oldPath ? { oldPath } : {}),
      status,
      staged: !untracked && status[0] !== ' ' && status[0] !== '?',
      unstaged: untracked || status[1] !== ' ',
      untracked,
      conflicted,
    });
  }
  return { branchLine, changes };
}

async function countUnpushedCommits(projectRoot: string, branch: string): Promise<number> {
  const parseCount = (output: string): number => {
    const value = Number.parseInt(output.trim(), 10);
    return Number.isFinite(value) && value > 0 ? value : 0;
  };
  try {
    await runGit(
      projectRoot,
      ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`],
      { projectRoot },
    );
    const result = await runGit(
      projectRoot,
      ['rev-list', '--count', `refs/remotes/origin/${branch}..HEAD`],
      { projectRoot },
    );
    return parseCount(result.stdout);
  } catch {
    try {
      const result = await runGit(projectRoot, ['rev-list', '--count', 'HEAD'], { projectRoot });
      return parseCount(result.stdout);
    } catch {
      return 0;
    }
  }
}

export async function gitStatus(
  workspaceRoot: string,
  projectId: string,
): Promise<GitStatusResult | GitNotRepositoryResult> {
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  if (!(await isGitRepository(projectRoot))) {
    return {
      isRepo: false,
      branch: null,
      detached: false,
      initial: false,
      upstream: null,
      ahead: 0,
      behind: 0,
      unpushed: 0,
      changes: [],
    };
  }
  const result = await runGit(projectRoot, ['status', '--porcelain=v1', '-b', '-z'], {
    projectRoot,
  });
  const parsed = parsePorcelain(result.stdout);
  let branchInfo: ReturnType<typeof parseBranchHeader>;
  if (parsed.branchLine) {
    branchInfo = parseBranchHeader(parsed.branchLine);
  } else {
    let branch: string | null = null;
    try {
      branch = (await runGit(projectRoot, ['symbolic-ref', '--short', 'HEAD'], { projectRoot })).stdout.trim() || null;
    } catch {
      branch = null;
    }
    branchInfo = {
      branch,
      detached: branch === 'HEAD',
      initial: false,
      upstream: null,
      ahead: 0,
      behind: 0,
    };
  }
  let unpushed = branchInfo.upstream ? branchInfo.ahead : 0;
  if (!branchInfo.upstream && !branchInfo.initial && !branchInfo.detached && branchInfo.branch) {
    unpushed = await countUnpushedCommits(projectRoot, branchInfo.branch);
  }
  return {
    isRepo: true,
    ...branchInfo,
    unpushed,
    changes: parsed.changes,
  };
}

function truncateOutput(value: string): { output: string; truncated: boolean } {
  if (value.length <= MAX_GIT_OUTPUT) return { output: value, truncated: false };
  return { output: `${value.slice(0, MAX_GIT_OUTPUT)}\n… [truncated]`, truncated: true };
}

export async function gitDiff(
  workspaceRoot: string,
  projectId: string,
  input: { path?: string; staged?: boolean },
): Promise<{ diff: string; truncated: boolean }> {
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  await requireGitRepository(projectRoot);
  const args = ['diff', '--no-color'];
  if (input.staged) args.push('--cached');
  if (input.path) {
    const normalized = normalizeWorkspacePath(input.path, false);
    args.push('--', normalized);
  }
  const result = await runGit(projectRoot, args, { projectRoot });
  return { diff: truncateOutput(result.stdout).output, truncated: result.stdout.length > MAX_GIT_OUTPUT };
}

export async function gitLog(
  workspaceRoot: string,
  projectId: string,
  input: { limit?: number; path?: string },
): Promise<{
  commits: Array<{ hash: string; author: string; date: string; subject: string }>;
}> {
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  await requireGitRepository(projectRoot);
  const limit = Math.max(1, Math.min(50, input.limit ?? 10));
  const args = ['log', `-n${limit}`, '--format=%H%x09%an%x09%aI%x09%s'];
  if (input.path) {
    const normalized = normalizeWorkspacePath(input.path, false);
    args.push('--', normalized);
  }
  try {
    const result = await runGit(projectRoot, args, { projectRoot });
    const commits = result.stdout
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [hash = '', author = '', date = '', subject = ''] = line.split('\t');
        return { hash, author, date, subject };
      });
    return { commits };
  } catch (error) {
    if (error instanceof RunnerError && /does not have any commits|bad default revision/i.test(error.message)) {
      return { commits: [] };
    }
    throw error;
  }
}

async function runGitBuffer(
  cwd: string,
  args: string[],
  options: { timeoutMs?: number; projectRoot?: string } = {},
): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    execFile(
      'git',
      args,
      {
        cwd,
        env: gitEnvironment(options.projectRoot),
        timeout: options.timeoutMs ?? 60_000,
        maxBuffer: 8 * 1024 * 1024,
        encoding: 'buffer',
      },
      (error, stdout, stderr) => {
        if (error) {
          const failed = error as Error & { stderr?: string | Buffer; stdout?: string | Buffer };
          const message =
            outputText(stderr ?? failed.stderr).trim() ||
            failed.message ||
            'Git command failed.';
          reject(
            new RunnerError(
              400,
              'GIT_FAILED',
              message.replace(/(https?:\/\/)[^\s/@]+@/gi, '$1***@').slice(0, 4000),
            ),
          );
          return;
        }
        const output = stdout as unknown;
        resolve(Buffer.isBuffer(output) ? output : Buffer.from(String(output ?? ''), 'utf8'));
      },
    );
  });
}

function normalizeGitRef(ref: string | undefined): string {
  const value = ref?.trim() || 'HEAD';
  if (!/^(?![.-])[A-Za-z0-9._/@{}~^:+-]{1,200}$/.test(value)) {
    throw new RunnerError(400, 'INVALID_REF', 'The Git reference is invalid.');
  }
  return value;
}

export interface GitCommitFile {
  path: string;
  change: 'A' | 'M' | 'D' | 'R' | 'T';
  oldPath?: string;
}

export async function gitCommitFiles(
  workspaceRoot: string,
  projectId: string,
  input: { ref?: string },
): Promise<{ files: GitCommitFile[]; truncated: boolean }> {
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  await requireGitRepository(projectRoot);
  const ref = normalizeGitRef(input.ref);
  const result = await runGit(
    projectRoot,
    ['diff-tree', '--no-commit-id', '--name-status', '-r', '-M', '--root', ref],
    { projectRoot },
  );
  const files: GitCommitFile[] = [];
  let truncated = false;
  for (const rawLine of result.stdout.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const [rawStatus = '', first = '', second = ''] = line.split('\t');
    const status = rawStatus[0]?.toUpperCase() ?? 'M';
    const change =
      status === 'A' || status === 'D' || status === 'R' || status === 'T' ? status : 'M';
    const pathValue = change === 'R' ? second : first;
    if (!pathValue) continue;
    if (files.length >= 500) {
      truncated = true;
      break;
    }
    files.push({
      path: pathValue,
      change,
      ...(change === 'R' && first ? { oldPath: first } : {}),
    });
  }
  return { files, truncated };
}

export async function gitReadCommitFile(
  workspaceRoot: string,
  projectId: string,
  input: { ref?: string; path: string },
): Promise<{ path: string; content: string; binary: boolean; size: number }> {
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  await requireGitRepository(projectRoot);
  const ref = normalizeGitRef(input.ref);
  const relative = normalizeWorkspacePath(input.path, false);
  const notFoundPattern = /does not exist|exists on disk, but not in|path '.*' does not exist/i;
  let buffer: Buffer;
  try {
    buffer = await runGitBuffer(projectRoot, ['show', `${ref}:${relative}`], { projectRoot });
  } catch (error) {
    if (error instanceof RunnerError && notFoundPattern.test(error.message)) {
      try {
        // A file deleted by the commit still exists in its parent commit.
        buffer = await runGitBuffer(projectRoot, ['show', `${ref}^:${relative}`], {
          projectRoot,
        });
      } catch (parentError) {
        if (parentError instanceof RunnerError && notFoundPattern.test(parentError.message)) {
          throw new RunnerError(404, 'COMMIT_FILE_NOT_FOUND', `File not found in commit: ${relative}`);
        }
        if (parentError instanceof RunnerError && parentError.code === 'GIT_FAILED') {
          throw new RunnerError(404, 'COMMIT_FILE_NOT_FOUND', `File not found in commit: ${relative}`);
        }
        throw parentError;
      }
    } else {
      throw error;
    }
  }
  if (buffer.length > LIMITS.projectFileMaxBytes) {
    throw new RunnerError(413, 'FILE_TOO_LARGE', 'The file from this commit is too large.');
  }
  if (buffer.includes(0)) {
    return { path: relative, content: '', binary: true, size: buffer.length };
  }
  try {
    const content = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    return { path: relative, content, binary: false, size: buffer.length };
  } catch {
    return { path: relative, content: '', binary: true, size: buffer.length };
  }
}

export async function gitShow(
  workspaceRoot: string,
  projectId: string,
  input: { ref?: string },
): Promise<{ output: string; truncated: boolean }> {
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  await requireGitRepository(projectRoot);
  const ref = input.ref?.trim() || 'HEAD';
  if (!/^(?![.-])[A-Za-z0-9._/@{}~^:+-]{1,200}$/.test(ref)) {
    throw new RunnerError(400, 'INVALID_REF', 'The Git reference is invalid.');
  }
  const result = await runGit(
    projectRoot,
    ['show', '--no-color', '--stat', '--patch', '--format=fuller', ref],
    { projectRoot },
  );
  const limited = truncateOutput(result.stdout);
  return { output: limited.output, truncated: limited.truncated };
}

export async function gitAdd(
  workspaceRoot: string,
  projectId: string,
  input: { paths: string[] },
): Promise<{ staged: string[] }> {
  if (input.paths.length === 0) throw new RunnerError(400, 'NO_PATHS', 'No paths were provided.');
  const normalized = input.paths
    .slice(0, 200)
    .map((item) => normalizeWorkspacePath(item, false));
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  return withProjectLock(projectId, async () => {
    await requireGitRepository(projectRoot);
    await runGit(projectRoot, ['add', '--', ...normalized], { projectRoot });
    return { staged: normalized };
  });
}

async function ensureCommitIdentity(projectRoot: string, args: string[]): Promise<string[]> {
  const additions = ['-c', 'commit.gpgsign=false'];
  try {
    const name = (await runGit(projectRoot, ['config', '--get', 'user.name'], { projectRoot })).stdout.trim();
    const email = (await runGit(projectRoot, ['config', '--get', 'user.email'], { projectRoot })).stdout.trim();
    if (!name) additions.push('-c', 'user.name=RumeCode');
    if (!email) additions.push('-c', 'user.email=rumecode@localhost');
  } catch {
    additions.push('-c', 'user.name=RumeCode', '-c', 'user.email=rumecode@localhost');
  }
  return [...additions, ...args];
}

export async function gitUnstage(
  workspaceRoot: string,
  projectId: string,
  input: { paths: string[] },
): Promise<{ unstaged: string[] }> {
  if (input.paths.length === 0) throw new RunnerError(400, 'NO_PATHS', 'No paths were provided.');
  const normalized = input.paths
    .slice(0, 200)
    .map((item) => normalizeWorkspacePath(item, false));
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  return withProjectLock(projectId, async () => {
    await requireGitRepository(projectRoot);
    try {
      await runGit(projectRoot, ['restore', '--staged', '--', ...normalized], { projectRoot });
    } catch {
      await runGit(projectRoot, ['rm', '--cached', '-r', '--ignore-unmatch', '--', ...normalized], {
        projectRoot,
      });
    }
    return { unstaged: normalized };
  });
}

export async function gitCommit(
  workspaceRoot: string,
  projectId: string,
  input: { message: string },
): Promise<{ hash: string; subject: string }> {
  const message = input.message.trim();
  if (!message) throw new RunnerError(400, 'EMPTY_MESSAGE', 'The commit message is required.');
  if (message.length > 5000) throw new RunnerError(400, 'MESSAGE_TOO_LONG', 'The commit message is too long.');
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  return withProjectLock(projectId, async () => {
    await requireGitRepository(projectRoot);
    const args = await ensureCommitIdentity(projectRoot, ['commit', '-m', message]);
    await runGit(projectRoot, args, { projectRoot });
    const hash = (await runGit(projectRoot, ['rev-parse', 'HEAD'], { projectRoot })).stdout.trim();
    return { hash, subject: message.split('\n')[0] ?? message };
  });
}

export interface GitPushResult {
  branch: string;
  pushed: number;
  upstream: string;
}

export async function gitPush(
  workspaceRoot: string,
  projectId: string,
): Promise<GitPushResult> {
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  return withProjectLock(projectId, async () => {
    await requireGitRepository(projectRoot);
    const status = await gitStatus(workspaceRoot, projectId);
    if (!status.isRepo) {
      throw new RunnerError(400, 'NOT_A_GIT_REPO', 'This project is not a Git repository.');
    }
    if (status.detached || !status.branch) {
      throw new RunnerError(
        400,
        'GIT_DETACHED_HEAD',
        'Cannot push from a detached HEAD. Switch to a branch first.',
      );
    }
    const branch = status.branch;
    if (branch.startsWith('-') || !/^[A-Za-z0-9._/@{}~^+-]{1,200}$/.test(branch)) {
      throw new RunnerError(400, 'INVALID_BRANCH', 'The current branch name cannot be pushed.');
    }
    if (status.initial) {
      throw new RunnerError(400, 'GIT_NO_COMMITS', 'There are no commits to push.');
    }
    if (status.unpushed <= 0) {
      throw new RunnerError(400, 'GIT_NOTHING_TO_PUSH', 'There are no unpushed commits.');
    }
    const pushed = status.unpushed;
    let upstream = status.upstream;
    let args: string[];
    if (upstream) {
      args = ['push'];
      try {
        const remote = (
          await runGit(projectRoot, ['config', '--get', `branch.${branch}.remote`], {
            projectRoot,
          })
        ).stdout.trim();
        const merge = (
          await runGit(projectRoot, ['config', '--get', `branch.${branch}.merge`], {
            projectRoot,
          })
        ).stdout.trim();
        if (remote && merge) args = ['push', remote, `HEAD:${merge}`];
      } catch {
        // Fall back to the configured upstream when branch config cannot be read.
      }
    } else {
      try {
        await runGit(projectRoot, ['remote', 'get-url', 'origin'], { projectRoot });
      } catch {
        throw new RunnerError(
          400,
          'GIT_NO_ORIGIN',
          'No origin remote is configured for this repository.',
        );
      }
      args = ['push', '--set-upstream', 'origin', 'HEAD'];
      upstream = `origin/${branch}`;
    }
    await runGit(projectRoot, args, { projectRoot, timeoutMs: 5 * 60 * 1000 });
    return { branch, pushed, upstream };
  });
}

export interface GitPullResult {
  branch: string;
  pulled: number;
  upstream: string;
}

function mapPullError(error: unknown): unknown {
  if (!(error instanceof RunnerError)) return error;
  const message = error.message;
  if (
    /not possible to fast-forward|cannot fast-forward|can't be fast-forwarded|cannot be fast-forwarded|diverging branches/i.test(
      message,
    )
  ) {
    return new RunnerError(
      400,
      'GIT_NOT_FAST_FORWARD',
      'The local branch and its upstream have diverged. Fast-forward is not possible; merge or rebase manually.',
    );
  }
  if (/would be overwritten by merge|Please commit your changes or stash them/i.test(message)) {
    return new RunnerError(
      400,
      'GIT_DIRTY_WORKTREE',
      'Commit or stash local changes before pulling.',
    );
  }
  if (
    /no tracking information|couldn't find remote ref|no such remote ref|does not match the name of your current branch/i.test(
      message,
    )
  ) {
    return new RunnerError(
      400,
      'GIT_NO_UPSTREAM',
      'No upstream branch is configured for the current branch, or it was not found on the remote.',
    );
  }
  return error;
}

function hasUncommittedChanges(changes: GitChange[]): boolean {
  return changes.some((change) => {
    if (!change.untracked) return true;
    // RumeCode creates `.rumecode/` in every project workspace; untracked metadata there
    // must not prevent pulling when the repository does not track it.
    return (
      change.path !== '.rumecode' &&
      change.path !== '.rumecode/' &&
      !change.path.startsWith('.rumecode/')
    );
  });
}

export async function gitPull(
  workspaceRoot: string,
  projectId: string,
): Promise<GitPullResult> {
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  return withProjectLock(projectId, async () => {
    await requireGitRepository(projectRoot);
    const status = await gitStatus(workspaceRoot, projectId);
    if (!status.isRepo) {
      throw new RunnerError(400, 'NOT_A_GIT_REPO', 'This project is not a Git repository.');
    }
    if (status.detached || !status.branch) {
      throw new RunnerError(
        400,
        'GIT_DETACHED_HEAD',
        'Cannot pull from a detached HEAD. Switch to a branch first.',
      );
    }
    const branch = status.branch;
    const upstream = status.upstream;
    if (!upstream) {
      throw new RunnerError(
        400,
        'GIT_NO_UPSTREAM',
        'No upstream branch is configured for the current branch.',
      );
    }
    if (hasUncommittedChanges(status.changes)) {
      throw new RunnerError(
        400,
        'GIT_DIRTY_WORKTREE',
        'Commit or stash local changes before pulling.',
      );
    }
    if (status.behind <= 0) {
      throw new RunnerError(400, 'GIT_NOTHING_TO_PULL', 'There are no incoming commits to pull.');
    }
    if (status.ahead > 0) {
      throw new RunnerError(
        400,
        'GIT_NOT_FAST_FORWARD',
        'The local branch and its upstream have diverged. Fast-forward is not possible; merge or rebase manually.',
      );
    }
    const before = (await runGit(projectRoot, ['rev-parse', 'HEAD'], { projectRoot })).stdout.trim();
    try {
      await runGit(projectRoot, ['pull', '--ff-only', '--no-rebase'], {
        projectRoot,
        timeoutMs: 5 * 60 * 1000,
      });
    } catch (error) {
      throw mapPullError(error);
    }
    let pulled = status.behind;
    try {
      const after = (await runGit(projectRoot, ['rev-parse', 'HEAD'], { projectRoot })).stdout.trim();
      if (before === after) {
        pulled = 0;
      } else {
        const count = (
          await runGit(projectRoot, ['rev-list', '--count', `${before}..${after}`], {
            projectRoot,
          })
        ).stdout.trim();
        const parsed = Number.parseInt(count, 10);
        if (Number.isFinite(parsed) && parsed >= 0) pulled = parsed;
      }
    } catch {
      // Keep the number of incoming commits observed before the pull when the count cannot be read.
    }
    return { branch, pulled, upstream };
  });
}

export interface GitBranchInfo {
  name: string;
  current: boolean;
  hash: string;
}

export async function gitBranch(
  workspaceRoot: string,
  projectId: string,
  input: { action?: 'list' | 'create' | 'switch' | 'delete'; name?: string },
): Promise<{ branches?: GitBranchInfo[]; branch?: string }> {
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  const action = input.action ?? 'list';
  if (action === 'list') {
    await requireGitRepository(projectRoot);
    const result = await runGit(
      projectRoot,
      ['branch', '--format=%(refname:short)%09%(HEAD)%09%(objectname:short)'],
      { projectRoot },
    );
    const branches = result.stdout
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [name = '', head = '', hash = ''] = line.split('\t');
        return { name, current: head === '*', hash };
      })
      .filter((branch) => branch.name);
    return { branches };
  }
  const name = input.name?.trim();
  if (!name || name.startsWith('-') || !/^[A-Za-z0-9._/@{}~^+-]{1,200}$/.test(name)) {
    throw new RunnerError(400, 'INVALID_BRANCH', 'The branch name is invalid.');
  }
  return withProjectLock(projectId, async () => {
    await requireGitRepository(projectRoot);
    await runGit(projectRoot, ['check-ref-format', '--branch', name], { projectRoot });
    if (action === 'create') {
      await runGit(projectRoot, ['branch', name], { projectRoot });
      return { branch: name };
    }
    if (action === 'switch') {
      await runGit(projectRoot, ['switch', name], { projectRoot });
      return { branch: name };
    }
    let currentBranch: string | null = null;
    try {
      currentBranch =
        (
          await runGit(projectRoot, ['symbolic-ref', '--short', 'HEAD'], { projectRoot })
        ).stdout.trim() || null;
    } catch {
      currentBranch = null;
    }
    if (currentBranch === name) {
      throw new RunnerError(
        400,
        'GIT_CANNOT_DELETE_CURRENT_BRANCH',
        'Cannot delete the branch currently checked out. Switch to another branch first.',
      );
    }
    try {
      await runGit(projectRoot, ['show-ref', '--verify', '--quiet', `refs/heads/${name}`], {
        projectRoot,
      });
    } catch {
      throw new RunnerError(400, 'GIT_BRANCH_NOT_FOUND', 'Branch was not found.');
    }
    try {
      await runGit(projectRoot, ['branch', '-d', name], { projectRoot });
    } catch (error) {
      if (error instanceof RunnerError && /not fully merged/i.test(error.message)) {
        throw new RunnerError(
          400,
          'GIT_BRANCH_NOT_MERGED',
          'The branch is not fully merged. Merge it before deleting.',
        );
      }
      throw error;
    }
    return { branch: name };
  });
}

export async function gitInit(
  workspaceRoot: string,
  projectId: string,
): Promise<GitStatusResult> {
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  return withProjectLock(projectId, async () => {
    if (!(await isGitRepository(projectRoot))) {
      await runGit(projectRoot, ['init'], { projectRoot });
      try {
        await runGit(projectRoot, ['symbolic-ref', 'HEAD', 'refs/heads/main'], { projectRoot });
      } catch {
        // The default branch name is acceptable if symbolic-ref is unavailable.
      }
    }
    const status = await gitStatus(workspaceRoot, projectId);
    if (!status.isRepo) throw new RunnerError(500, 'GIT_INIT_FAILED', 'Git initialization failed.');
    return status;
  });
}

export async function gitClone(
  workspaceRoot: string,
  projectId: string,
  input: { url: string },
): Promise<GitStatusResult> {
  let url: URL;
  try {
    url = new URL(input.url);
  } catch {
    throw new RunnerError(400, 'INVALID_GIT_URL', 'The Git URL is invalid.');
  }
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new RunnerError(400, 'INVALID_GIT_URL', 'Use an https Git URL without embedded credentials.');
  }
  const projectRoot = projectDirectory(workspaceRoot, validateProjectId(projectId));
  return withProjectLock(projectId, async () => {
    await fs.mkdir(path.dirname(projectRoot), { recursive: true });
    await fs.rm(projectRoot, { recursive: true, force: true });
    try {
      await runGit(
        path.dirname(projectRoot),
        ['clone', '--depth', '1', '--no-tags', '--single-branch', '--', url.toString(), projectRoot],
        { timeoutMs: 5 * 60 * 1000 },
      );
      await initializeProjectConfig(projectRoot);
    } catch (error) {
      await fs.rm(projectRoot, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
    const status = await gitStatus(workspaceRoot, projectId);
    if (!status.isRepo) throw new RunnerError(500, 'GIT_CLONE_FAILED', 'The cloned project is not a Git repository.');
    return status;
  });
}

export { isGitRepository };
