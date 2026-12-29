import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  isPathInside,
  normalizeWorkspacePath,
  resolveWorkspacePath,
  workspaceRelative,
} from '@rumecode/security';
import { RunnerError, isNodeError } from './errors';
import { isAiIgnored, loadIgnoreMatchers, type IgnoreMatchers } from './ignore';
import { withProjectLock } from './lock';
import { checkpointStateRoot, ensureProjectDirectory, validateProjectId } from './workspace';

const CHECKPOINT_ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;
const MAX_CHECKPOINT_ENTRIES = 5000;
const MAX_CHECKPOINT_BYTES = 32 * 1024 * 1024;
const MAX_CHECKPOINT_FILE_BYTES = 24 * 1024 * 1024;
const MAX_CHECKPOINT_DEPTH = 50;

type PathKind = 'file' | 'directory' | 'symlink' | 'other';

interface DirectoryEntrySnapshot {
  path: string;
  kind: 'file' | 'directory' | 'symlink';
  contentBase64?: string;
  mode?: number;
  linkTarget?: string;
}

interface PathState {
  exists: boolean;
  kind?: PathKind;
  hash?: string;
  mode?: number;
  contentBase64?: string;
  linkTarget?: string;
  entries?: DirectoryEntrySnapshot[];
}

interface CheckpointRecord {
  version: 1;
  id: string;
  seq: number;
  path: string;
  before: PathState;
  after: PathState | null;
  createdAt: number;
  completedAt: number | null;
}

interface SnapshotEntry {
  path: string;
  kind: 'file' | 'directory' | 'symlink';
  mode: number;
  sha256?: string;
  contentBase64?: string;
  linkTarget?: string;
}

interface CheckpointSnapshot {
  version: 1;
  id: string;
  createdAt: number;
  fileCount: number;
  totalBytes: number;
  entries: SnapshotEntry[];
}

interface UserEditsFile {
  version: 1;
  paths: string[];
}

interface SnapshotBudget {
  entries: number;
  bytes: number;
  totalFiles: number;
}

interface CurrentEntry {
  path: string;
  kind: PathKind;
}

type SnapshotRestoreAction =
  | { type: 'directory'; path: string; mode: number; replace: boolean }
  | { type: 'file'; path: string; mode: number; contentBase64: string }
  | { type: 'symlink'; path: string; linkTarget: string }
  | { type: 'remove'; path: string }
  | { type: 'rmdir'; path: string };

export type CheckpointFileChange = 'added' | 'modified' | 'deleted';

export interface CheckpointPreviewFile {
  path: string;
  change: CheckpointFileChange;
  conflict: boolean;
  reason: string | null;
}

interface SnapshotRestorePlan {
  actions: SnapshotRestoreAction[];
  conflicts: CheckpointConflict[];
  filesToRestore: number;
  files: CheckpointPreviewFile[];
}

export interface CheckpointConflict {
  path: string;
  reason: string;
}

export interface RestoreCheckpointResult {
  restoredFiles: number;
  conflicts: CheckpointConflict[];
}

export interface CheckpointPreviewResult {
  checkpointId: string;
  kind: 'snapshot' | 'changes' | 'empty';
  hasChanges: boolean;
  filesToRestore: number;
  files: CheckpointPreviewFile[];
  conflicts: CheckpointConflict[];
}

export interface CreateCheckpointSnapshotResult {
  id: string;
  createdAt: number;
  fileCount: number;
  totalBytes: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateCheckpointId(checkpointId: string): string {
  if (!CHECKPOINT_ID_PATTERN.test(checkpointId)) {
    throw new RunnerError(400, 'INVALID_CHECKPOINT_ID', 'Checkpoint ID is invalid');
  }
  return checkpointId;
}

function checkpointDirectory(
  workspaceRoot: string,
  projectId: string,
  checkpointId: string,
): string {
  return path.join(
    checkpointStateRoot(workspaceRoot, projectId),
    validateCheckpointId(checkpointId),
  );
}

function recordFileName(seq: number): string {
  return `${String(seq).padStart(6, '0')}.json`;
}

async function hashFileStream(absolutePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(absolutePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function checkBudget(budget: SnapshotBudget): void {
  if (budget.entries > MAX_CHECKPOINT_ENTRIES) {
    throw new RunnerError(
      413,
      'CHECKPOINT_TOO_LARGE',
      `The checkpoint exceeds ${MAX_CHECKPOINT_ENTRIES} file entries.`,
    );
  }
  if (budget.bytes > MAX_CHECKPOINT_BYTES) {
    throw new RunnerError(413, 'CHECKPOINT_TOO_LARGE', 'The checkpoint is too large.');
  }
}

async function snapshotDirectory(
  absoluteDirectory: string,
  relativePrefix: string,
  entries: DirectoryEntrySnapshot[],
  budget: SnapshotBudget,
  depth: number,
): Promise<void> {
  if (depth > MAX_CHECKPOINT_DEPTH) {
    throw new RunnerError(413, 'CHECKPOINT_TOO_LARGE', 'The directory tree is too deep to checkpoint.');
  }
  const names = (await fs.readdir(absoluteDirectory)).sort();
  for (const name of names) {
    const absolutePath = path.join(absoluteDirectory, name);
    const relativePath = relativePrefix ? `${relativePrefix}/${name}` : name;
    const stat = await fs.lstat(absolutePath);
    budget.entries += 1;
    checkBudget(budget);
    if (stat.isSymbolicLink()) {
      entries.push({
        path: relativePath,
        kind: 'symlink',
        linkTarget: await fs.readlink(absolutePath),
      });
    } else if (stat.isDirectory()) {
      entries.push({ path: relativePath, kind: 'directory', mode: stat.mode & 0o777 });
      await snapshotDirectory(absolutePath, relativePath, entries, budget, depth + 1);
    } else if (stat.isFile()) {
      if (stat.size > MAX_CHECKPOINT_FILE_BYTES) {
        throw new RunnerError(
          413,
          'CHECKPOINT_TOO_LARGE',
          `The file ${relativePath} is too large to checkpoint.`,
        );
      }
      budget.bytes += stat.size;
      budget.totalFiles += 1;
      checkBudget(budget);
      const data = await fs.readFile(absolutePath);
      entries.push({
        path: relativePath,
        kind: 'file',
        mode: stat.mode & 0o777,
        contentBase64: data.toString('base64'),
      });
    } else {
      throw new RunnerError(
        415,
        'CHECKPOINT_UNSUPPORTED_FILE',
        `The checkpoint cannot represent ${relativePath}.`,
      );
    }
  }
}

async function collectSnapshotEntries(
  absoluteDirectory: string,
  relativePrefix: string,
  entries: SnapshotEntry[],
  budget: SnapshotBudget,
  matchers: IgnoreMatchers,
  depth: number,
): Promise<void> {
  if (depth > MAX_CHECKPOINT_DEPTH) {
    throw new RunnerError(413, 'CHECKPOINT_TOO_LARGE', 'The directory tree is too deep to checkpoint.');
  }
  const names = (await fs.readdir(absoluteDirectory)).sort();
  for (const name of names) {
    const absolutePath = path.join(absoluteDirectory, name);
    const relativePath = relativePrefix ? `${relativePrefix}/${name}` : name;
    const stat = await fs.lstat(absolutePath);
    const isDirectory = stat.isDirectory() && !stat.isSymbolicLink();
    if (isAiIgnored(matchers, relativePath, isDirectory)) continue;
    budget.entries += 1;
    checkBudget(budget);
    if (stat.isSymbolicLink()) {
      entries.push({
        path: relativePath,
        kind: 'symlink',
        mode: stat.mode & 0o777,
        linkTarget: await fs.readlink(absolutePath),
      });
    } else if (stat.isDirectory()) {
      entries.push({ path: relativePath, kind: 'directory', mode: stat.mode & 0o777 });
      await collectSnapshotEntries(
        absolutePath,
        relativePath,
        entries,
        budget,
        matchers,
        depth + 1,
      );
    } else if (stat.isFile()) {
      if (stat.size > MAX_CHECKPOINT_FILE_BYTES) {
        throw new RunnerError(
          413,
          'CHECKPOINT_TOO_LARGE',
          `The file ${relativePath} is too large to checkpoint.`,
        );
      }
      budget.bytes += stat.size;
      budget.totalFiles += 1;
      checkBudget(budget);
      const data = await fs.readFile(absolutePath);
      entries.push({
        path: relativePath,
        kind: 'file',
        mode: stat.mode & 0o777,
        sha256: createHash('sha256').update(data).digest('hex'),
        contentBase64: data.toString('base64'),
      });
    } else {
      throw new RunnerError(
        415,
        'CHECKPOINT_UNSUPPORTED_FILE',
        `The checkpoint cannot represent ${relativePath}.`,
      );
    }
  }
}

async function hashDirectory(
  absoluteDirectory: string,
  relativePrefix: string,
  hash: ReturnType<typeof createHash>,
  budget: SnapshotBudget,
  depth: number,
): Promise<void> {
  if (depth > MAX_CHECKPOINT_DEPTH) {
    throw new RunnerError(413, 'CHECKPOINT_TOO_LARGE', 'The directory tree is too deep to hash.');
  }
  const names = (await fs.readdir(absoluteDirectory)).sort();
  for (const name of names) {
    const absolutePath = path.join(absoluteDirectory, name);
    const relativePath = relativePrefix ? `${relativePrefix}/${name}` : name;
    const stat = await fs.lstat(absolutePath);
    budget.entries += 1;
    checkBudget(budget);
    if (stat.isSymbolicLink()) {
      const target = await fs.readlink(absolutePath);
      hash.update(`L\0${relativePath}\0${target}\0`);
    } else if (stat.isDirectory()) {
      hash.update(`D\0${relativePath}\0`);
      await hashDirectory(absolutePath, relativePath, hash, budget, depth + 1);
    } else if (stat.isFile()) {
      budget.bytes += stat.size;
      budget.totalFiles += 1;
      checkBudget(budget);
      const fileHash = await hashFileStream(absolutePath);
      hash.update(`F\0${relativePath}\0${fileHash}\0`);
    } else {
      hash.update(`O\0${relativePath}\0`);
    }
  }
}

async function stateFromAbsolute(
  absolutePath: string,
  includeContent: boolean,
  budget?: SnapshotBudget,
): Promise<PathState> {
  try {
    const stat = await fs.lstat(absolutePath);
    const snapshotBudget = budget ?? { entries: 0, bytes: 0, totalFiles: 0 };
    if (stat.isSymbolicLink()) {
      return {
        exists: true,
        kind: 'symlink',
        linkTarget: await fs.readlink(absolutePath),
        mode: stat.mode & 0o777,
      };
    }
    if (stat.isFile()) {
      if (includeContent) {
        if (stat.size > MAX_CHECKPOINT_FILE_BYTES) {
          throw new RunnerError(413, 'CHECKPOINT_TOO_LARGE', 'The file is too large to checkpoint.');
        }
        snapshotBudget.bytes += stat.size;
        snapshotBudget.totalFiles += 1;
        checkBudget(snapshotBudget);
        const data = await fs.readFile(absolutePath);
        return {
          exists: true,
          kind: 'file',
          hash: createHash('sha256').update(data).digest('hex'),
          mode: stat.mode & 0o777,
          contentBase64: data.toString('base64'),
        };
      }
      return {
        exists: true,
        kind: 'file',
        hash: await hashFileStream(absolutePath),
        mode: stat.mode & 0o777,
      };
    }
    if (stat.isDirectory()) {
      if (includeContent) {
        const entries: DirectoryEntrySnapshot[] = [];
        await snapshotDirectory(absolutePath, '', entries, snapshotBudget, 0);
        const hash = createHash('sha256');
        hash.update(JSON.stringify(entries.map((entry) => [entry.path, entry.kind, entry.linkTarget ?? ''])));
        return {
          exists: true,
          kind: 'directory',
          hash: hash.digest('hex'),
          mode: stat.mode & 0o777,
          entries,
        };
      }
      const hash = createHash('sha256');
      await hashDirectory(absolutePath, '', hash, snapshotBudget, 0);
      return {
        exists: true,
        kind: 'directory',
        hash: hash.digest('hex'),
        mode: stat.mode & 0o777,
      };
    }
    return { exists: true, kind: 'other', mode: stat.mode & 0o777 };
  } catch (error) {
    if (isNodeError(error, 'ENOENT')) return { exists: false };
    throw error;
  }
}

async function nextSequence(directory: string): Promise<number> {
  let names: string[] = [];
  try {
    names = await fs.readdir(directory);
  } catch (error) {
    if (!isNodeError(error, 'ENOENT')) throw error;
  }
  let maximum = 0;
  for (const name of names) {
    const match = /^(\d{6})\.json$/.exec(name);
    if (match) maximum = Math.max(maximum, Number(match[1]));
  }
  return maximum + 1;
}

async function writeJsonAtomic(filePath: string, value: unknown): Promise<void> {
  const temporary = `${filePath}.${randomBytes(6).toString('hex')}.tmp`;
  await fs.writeFile(temporary, JSON.stringify(value), { mode: 0o600 });
  await fs.rename(temporary, filePath);
}

async function writeRecord(filePath: string, record: CheckpointRecord): Promise<void> {
  await writeJsonAtomic(filePath, record);
}

export interface BeginCheckpointOperation {
  checkpointId: string;
  record: CheckpointRecord;
  recordPath: string;
}

export async function beginCheckpointOperation(
  workspaceRoot: string,
  projectId: string,
  checkpointId: string,
  relativePath: string,
): Promise<BeginCheckpointOperation> {
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  const directory = checkpointDirectory(workspaceRoot, projectId, checkpointId);
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });

  const resolved = await resolveWorkspacePath(projectRoot, relativePath, {
    followFinalSymlink: false,
    mustExist: false,
    allowRoot: false,
  });
  const actualRelative = workspaceRelative(resolved.realRoot, resolved.absolutePath);
  if (!actualRelative) {
    throw new RunnerError(400, 'INVALID_PATH', 'The project root cannot be checkpointed as a file');
  }

  const before = await stateFromAbsolute(resolved.absolutePath, true);
  const seq = await nextSequence(directory);
  const record: CheckpointRecord = {
    version: 1,
    id: checkpointId,
    seq,
    path: actualRelative,
    before,
    after: null,
    createdAt: Date.now(),
    completedAt: null,
  };
  const recordPath = path.join(directory, recordFileName(seq));
  await writeRecord(recordPath, record);
  return { checkpointId, record, recordPath };
}

export async function finishCheckpointOperation(
  workspaceRoot: string,
  projectId: string,
  operation: BeginCheckpointOperation,
): Promise<void> {
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  let after: PathState;
  try {
    const resolved = await resolveWorkspacePath(projectRoot, operation.record.path, {
      followFinalSymlink: false,
      mustExist: false,
      allowRoot: false,
    });
    after = await stateFromAbsolute(resolved.absolutePath, false);
  } catch {
    after = { exists: true, kind: 'other' };
  }
  const updated: CheckpointRecord = {
    ...operation.record,
    after,
    completedAt: Date.now(),
  };
  await writeRecord(operation.recordPath, updated);
}

export async function withCheckpointOperation<T>(
  workspaceRoot: string,
  projectId: string,
  checkpointId: string | null | undefined,
  relativePath: string,
  operation: () => Promise<T>,
): Promise<T> {
  if (!checkpointId) return operation();
  const checkpoint = await beginCheckpointOperation(
    workspaceRoot,
    projectId,
    checkpointId,
    relativePath,
  );
  let result: T | undefined;
  let failure: { error: unknown } | null = null;
  try {
    result = await operation();
  } catch (error) {
    failure = { error };
  }
  try {
    await finishCheckpointOperation(workspaceRoot, projectId, checkpoint);
  } catch (error) {
    if (!isNodeError(error, 'ENOENT')) throw error;
  }
  if (failure) throw failure.error;
  return result as T;
}

export async function withTwoPathCheckpoint<T>(
  workspaceRoot: string,
  projectId: string,
  checkpointId: string | null | undefined,
  firstPath: string,
  secondPath: string | null,
  operation: () => Promise<T>,
): Promise<T> {
  if (!checkpointId) return operation();
  const first = await beginCheckpointOperation(workspaceRoot, projectId, checkpointId, firstPath);
  const second = secondPath
    ? await beginCheckpointOperation(workspaceRoot, projectId, checkpointId, secondPath)
    : null;
  let result: T | undefined;
  let failure: { error: unknown } | null = null;
  try {
    result = await operation();
  } catch (error) {
    failure = { error };
  }
  try {
    await finishCheckpointOperation(workspaceRoot, projectId, first);
    if (second) await finishCheckpointOperation(workspaceRoot, projectId, second);
  } catch (error) {
    if (!isNodeError(error, 'ENOENT')) throw error;
  }
  if (failure) throw failure.error;
  return result as T;
}

function statesMatch(current: PathState, expected: PathState): boolean {
  if (current.exists !== expected.exists) return false;
  if (!expected.exists) return true;
  if (current.kind !== expected.kind) return false;
  if (expected.kind === 'file' || expected.kind === 'directory') {
    return current.hash === expected.hash;
  }
  if (expected.kind === 'symlink') {
    return current.linkTarget === expected.linkTarget;
  }
  return true;
}

async function removeCurrentPath(absolutePath: string): Promise<void> {
  try {
    const stat = await fs.lstat(absolutePath);
    if (stat.isDirectory() && !stat.isSymbolicLink()) {
      await fs.rm(absolutePath, { recursive: true, force: true });
    } else {
      await fs.unlink(absolutePath);
    }
  } catch (error) {
    if (!isNodeError(error, 'ENOENT')) throw error;
  }
}

async function writeFileAtomic(absolutePath: string, data: Buffer, mode?: number): Promise<void> {
  await fs.mkdir(path.dirname(absolutePath), { recursive: true });
  const temporary = path.join(
    path.dirname(absolutePath),
    `.rumecode-restore-${randomBytes(6).toString('hex')}.tmp`,
  );
  await fs.writeFile(temporary, data, { mode: mode ?? 0o644 });
  await fs.rename(temporary, absolutePath);
  if (mode !== undefined) {
    try {
      await fs.chmod(absolutePath, mode & 0o777);
    } catch {
      // Mode preservation is best effort.
    }
  }
}

async function restoreBeforeState(absolutePath: string, before: PathState): Promise<void> {
  if (!before.exists) {
    await removeCurrentPath(absolutePath);
    return;
  }
  await removeCurrentPath(absolutePath);
  await fs.mkdir(path.dirname(absolutePath), { recursive: true });
  if (before.kind === 'file') {
    const data = before.contentBase64 ? Buffer.from(before.contentBase64, 'base64') : Buffer.alloc(0);
    await writeFileAtomic(absolutePath, data, before.mode);
    return;
  }
  if (before.kind === 'symlink') {
    await fs.symlink(before.linkTarget ?? '', absolutePath);
    return;
  }
  if (before.kind === 'directory') {
    await fs.mkdir(absolutePath, { recursive: true, mode: before.mode ?? 0o755 });
    const entries = before.entries ?? [];
    const directories = entries
      .filter((entry) => entry.kind === 'directory')
      .sort((left, right) => left.path.split('/').length - right.path.split('/').length);
    for (const entry of directories) {
      const safe = normalizeWorkspacePath(entry.path, false);
      await fs.mkdir(path.join(absolutePath, ...safe.split('/')), { recursive: true });
    }
    for (const entry of entries) {
      if (entry.kind === 'directory') continue;
      const safe = normalizeWorkspacePath(entry.path, false);
      const destination = path.join(absolutePath, ...safe.split('/'));
      await fs.mkdir(path.dirname(destination), { recursive: true });
      if (entry.kind === 'file') {
        const data = entry.contentBase64 ? Buffer.from(entry.contentBase64, 'base64') : Buffer.alloc(0);
        await fs.writeFile(destination, data, { mode: entry.mode ?? 0o644 });
      } else if (entry.kind === 'symlink') {
        await fs.symlink(entry.linkTarget ?? '', destination);
      }
    }
    return;
  }
  throw new RunnerError(409, 'CHECKPOINT_RESTORE_UNSUPPORTED', 'This file type cannot be restored');
}

function absoluteFromRelative(projectRoot: string, relativePath: string): string {
  const normalized = normalizeWorkspacePath(relativePath, false);
  const absolutePath = path.join(projectRoot, ...normalized.split('/'));
  if (!isPathInside(projectRoot, absolutePath)) {
    throw new RunnerError(400, 'INVALID_PATH', 'The path escapes the project workspace');
  }
  return absolutePath;
}

async function lstatKind(absolutePath: string): Promise<PathKind | null> {
  try {
    const stat = await fs.lstat(absolutePath);
    if (stat.isSymbolicLink()) return 'symlink';
    if (stat.isDirectory()) return 'directory';
    if (stat.isFile()) return 'file';
    return 'other';
  } catch (error) {
    if (isNodeError(error, 'ENOENT') || isNodeError(error, 'ENOTDIR')) return null;
    throw error;
  }
}

function pathDepth(relativePath: string): number {
  let depth = 0;
  for (const character of relativePath) {
    if (character === '/') depth += 1;
  }
  return depth;
}

function isUserTouched(relativePath: string, userPaths: string[]): boolean {
  for (const touched of userPaths) {
    if (relativePath === touched || relativePath.startsWith(`${touched}/`)) return true;
  }
  return false;
}

function validateSnapshot(value: unknown): CheckpointSnapshot {
  if (!isRecord(value) || value.version !== 1) throw new Error('Invalid snapshot');
  const id = value.id;
  const createdAt = value.createdAt;
  const fileCount = value.fileCount;
  const totalBytes = value.totalBytes;
  const rawEntries = value.entries;
  if (typeof id !== 'string' || typeof createdAt !== 'number') {
    throw new Error('Invalid snapshot');
  }
  if (typeof fileCount !== 'number' || typeof totalBytes !== 'number') {
    throw new Error('Invalid snapshot');
  }
  if (!Array.isArray(rawEntries)) throw new Error('Invalid snapshot');
  const entries: SnapshotEntry[] = [];
  const seen = new Set<string>();
  for (const rawEntry of rawEntries) {
    if (!isRecord(rawEntry)) throw new Error('Invalid snapshot entry');
    const entryPath = rawEntry.path;
    const entryMode = rawEntry.mode;
    if (typeof entryPath !== 'string' || typeof entryMode !== 'number') {
      throw new Error('Invalid snapshot entry');
    }
    const normalizedPath = normalizeWorkspacePath(entryPath, false);
    if (normalizedPath !== entryPath || seen.has(normalizedPath)) {
      throw new Error('Invalid snapshot entry');
    }
    seen.add(normalizedPath);
    if (rawEntry.kind === 'directory') {
      entries.push({ path: normalizedPath, kind: 'directory', mode: entryMode });
    } else if (rawEntry.kind === 'symlink') {
      const linkTarget = rawEntry.linkTarget;
      if (typeof linkTarget !== 'string') throw new Error('Invalid snapshot entry');
      entries.push({
        path: normalizedPath,
        kind: 'symlink',
        mode: entryMode,
        linkTarget,
      });
    } else if (rawEntry.kind === 'file') {
      const contentBase64 = rawEntry.contentBase64;
      const sha256 = rawEntry.sha256;
      if (typeof contentBase64 !== 'string' || typeof sha256 !== 'string') {
        throw new Error('Invalid snapshot entry');
      }
      entries.push({
        path: normalizedPath,
        kind: 'file',
        mode: entryMode,
        sha256,
        contentBase64,
      });
    } else {
      throw new Error('Invalid snapshot entry');
    }
  }
  return {
    version: 1,
    id,
    createdAt,
    fileCount,
    totalBytes,
    entries,
  };
}

async function loadSnapshot(directory: string): Promise<CheckpointSnapshot | null> {
  let raw: string;
  try {
    raw = await fs.readFile(path.join(directory, 'snapshot.json'), 'utf8');
  } catch (error) {
    if (isNodeError(error, 'ENOENT')) return null;
    throw error;
  }
  try {
    return validateSnapshot(JSON.parse(raw) as unknown);
  } catch {
    throw new RunnerError(409, 'CHECKPOINT_INVALID', 'The checkpoint snapshot is unreadable.');
  }
}

async function readUserEdits(directory: string): Promise<string[]> {
  let raw: string;
  try {
    raw = await fs.readFile(path.join(directory, 'user-edits.json'), 'utf8');
  } catch (error) {
    if (isNodeError(error, 'ENOENT')) return [];
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    throw new RunnerError(409, 'CHECKPOINT_INVALID', 'The checkpoint user edit log is unreadable.');
  }
  if (!isRecord(parsed)) {
    throw new RunnerError(409, 'CHECKPOINT_INVALID', 'The checkpoint user edit log is unreadable.');
  }
  const parsedPaths = parsed.paths;
  if (!Array.isArray(parsedPaths)) {
    throw new RunnerError(409, 'CHECKPOINT_INVALID', 'The checkpoint user edit log is unreadable.');
  }
  const paths: string[] = [];
  for (const item of parsedPaths) {
    if (typeof item !== 'string' || !item) continue;
    try {
      const normalized = normalizeWorkspacePath(item, false);
      if (normalized) paths.push(normalized);
    } catch {
      // Skip malformed entries.
    }
  }
  return paths;
}

async function readRecordNames(directory: string, newestFirst: boolean): Promise<string[] | null> {
  try {
    const names = (await fs.readdir(directory))
      .filter((name) => /^\d{6}\.json$/.test(name))
      .sort();
    return newestFirst ? names.reverse() : names;
  } catch (error) {
    if (isNodeError(error, 'ENOENT')) return null;
    throw error;
  }
}

async function listCurrentTree(
  absoluteDirectory: string,
  relativePrefix: string,
  entries: CurrentEntry[],
  matchers: IgnoreMatchers,
): Promise<void> {
  const names = (await fs.readdir(absoluteDirectory)).sort();
  for (const name of names) {
    const absolutePath = path.join(absoluteDirectory, name);
    const relativePath = relativePrefix ? `${relativePrefix}/${name}` : name;
    const stat = await fs.lstat(absolutePath);
    const isDirectory = stat.isDirectory() && !stat.isSymbolicLink();
    if (isAiIgnored(matchers, relativePath, isDirectory)) continue;
    if (stat.isSymbolicLink()) {
      entries.push({ path: relativePath, kind: 'symlink' });
    } else if (stat.isDirectory()) {
      entries.push({ path: relativePath, kind: 'directory' });
      await listCurrentTree(absolutePath, relativePath, entries, matchers);
    } else if (stat.isFile()) {
      entries.push({ path: relativePath, kind: 'file' });
    } else {
      entries.push({ path: relativePath, kind: 'other' });
    }
  }
}

async function snapshotEntryMatches(
  entry: SnapshotEntry,
  absolutePath: string,
  currentKind: PathKind | null,
): Promise<boolean> {
  if (currentKind !== entry.kind) return false;
  if (entry.kind === 'file') {
    try {
      return (await hashFileStream(absolutePath)) === entry.sha256;
    } catch {
      return false;
    }
  }
  if (entry.kind === 'symlink') {
    try {
      return (await fs.readlink(absolutePath)) === entry.linkTarget;
    } catch {
      return false;
    }
  }
  return currentKind === 'directory';
}

function snapshotFileChange(currentKind: PathKind | null): CheckpointFileChange {
  return currentKind === null ? 'deleted' : 'modified';
}

async function buildSnapshotRestorePlan(
  projectReal: string,
  snapshot: CheckpointSnapshot,
  userPaths: string[],
): Promise<SnapshotRestorePlan> {
  const matchers = await loadIgnoreMatchers(projectReal);
  const snapshotMap = new Map<string, SnapshotEntry>();
  for (const entry of snapshot.entries) snapshotMap.set(entry.path, entry);

  const sortedEntries = [...snapshot.entries].sort((left, right) => {
    const depthDifference = pathDepth(left.path) - pathDepth(right.path);
    if (depthDifference !== 0) return depthDifference;
    if (left.kind === 'directory' && right.kind !== 'directory') return -1;
    if (left.kind !== 'directory' && right.kind === 'directory') return 1;
    return left.path.localeCompare(right.path);
  });

  const actions: SnapshotRestoreAction[] = [];
  const conflicts: CheckpointConflict[] = [];
  const files: CheckpointPreviewFile[] = [];
  const blockedUserDirectories: Array<{ path: string; reason: string }> = [];
  let filesToRestore = 0;

  const blockedDirectoryFor = (
    relativePath: string,
  ): { path: string; reason: string } | null =>
    blockedUserDirectories.find((directory) => relativePath.startsWith(`${directory.path}/`)) ?? null;
  const hasUserTouchedInside = (relativePath: string): boolean =>
    userPaths.some((touched) => touched.startsWith(`${relativePath}/`));

  for (const entry of sortedEntries) {
    const blocked = blockedDirectoryFor(entry.path);
    if (blocked) {
      if (entry.kind === 'directory') continue;
      const absolutePath = absoluteFromRelative(projectReal, entry.path);
      const currentKind = await lstatKind(absolutePath);
      const matches = await snapshotEntryMatches(entry, absolutePath, currentKind);
      if (!matches) {
        files.push({
          path: entry.path,
          change: snapshotFileChange(currentKind),
          conflict: true,
          reason: blocked.reason,
        });
      }
      continue;
    }
    const absolutePath = absoluteFromRelative(projectReal, entry.path);
    const currentKind = await lstatKind(absolutePath);
    const touched = isUserTouched(entry.path, userPaths);

    if (entry.kind === 'directory') {
      if (touched) {
        if (currentKind === 'directory') continue;
        const reason =
          currentKind === null
            ? 'You deleted this folder after the checkpoint; it was kept deleted'
            : 'You changed this path after the checkpoint; your change was kept';
        conflicts.push({ path: entry.path, reason });
        blockedUserDirectories.push({ path: entry.path, reason });
        continue;
      }
      if (currentKind === 'directory') continue;
      actions.push({
        type: 'directory',
        path: entry.path,
        mode: entry.mode,
        replace: currentKind !== null,
      });
      continue;
    }

    const matches = await snapshotEntryMatches(entry, absolutePath, currentKind);

    if (touched) {
      if (matches) continue;
      const reason =
        currentKind === null
          ? 'You deleted this file after the checkpoint; it was kept deleted'
          : 'You changed this file after the checkpoint; your version was kept';
      conflicts.push({ path: entry.path, reason });
      files.push({
        path: entry.path,
        change: snapshotFileChange(currentKind),
        conflict: true,
        reason,
      });
      continue;
    }
    if (matches) continue;
    if (currentKind === 'directory' && hasUserTouchedInside(entry.path)) {
      const reason =
        'This path contains files you changed after the checkpoint; your files were kept';
      conflicts.push({ path: entry.path, reason });
      files.push({
        path: entry.path,
        change: 'modified',
        conflict: true,
        reason,
      });
      continue;
    }
    if (entry.kind === 'file') {
      actions.push({
        type: 'file',
        path: entry.path,
        mode: entry.mode,
        contentBase64: entry.contentBase64 ?? '',
      });
    } else {
      actions.push({ type: 'symlink', path: entry.path, linkTarget: entry.linkTarget ?? '' });
    }
    filesToRestore += 1;
    files.push({
      path: entry.path,
      change: snapshotFileChange(currentKind),
      conflict: false,
      reason: null,
    });
  }

  const currentEntries: CurrentEntry[] = [];
  await listCurrentTree(projectReal, '', currentEntries, matchers);
  const extras = currentEntries
    .filter((entry) => !snapshotMap.has(entry.path))
    .sort((left, right) => {
      const depthDifference = pathDepth(right.path) - pathDepth(left.path);
      if (depthDifference !== 0) return depthDifference;
      if (left.kind === 'directory' && right.kind !== 'directory') return 1;
      if (left.kind !== 'directory' && right.kind === 'directory') return -1;
      return left.path.localeCompare(right.path);
    });

  const preservedUserExtraDirectories: Array<{ path: string; reason: string }> = [];
  for (const entry of extras) {
    if (isUserTouched(entry.path, userPaths)) {
      const preservedDirectory = preservedUserExtraDirectories.find((directory) =>
        entry.path.startsWith(`${directory.path}/`),
      );
      if (preservedDirectory) {
        if (entry.kind !== 'directory') {
          files.push({
            path: entry.path,
            change: 'added',
            conflict: true,
            reason: preservedDirectory.reason,
          });
        }
        continue;
      }
      const reason =
        entry.kind === 'directory'
          ? 'You created this folder after the checkpoint; it was kept'
          : 'You created this file after the checkpoint; it was kept';
      conflicts.push({ path: entry.path, reason });
      if (entry.kind === 'directory') {
        preservedUserExtraDirectories.push({ path: entry.path, reason });
      } else {
        files.push({
          path: entry.path,
          change: 'added',
          conflict: true,
          reason,
        });
      }
      continue;
    }
    if (entry.kind === 'directory') {
      actions.push({ type: 'rmdir', path: entry.path });
    } else {
      actions.push({ type: 'remove', path: entry.path });
      filesToRestore += 1;
      files.push({
        path: entry.path,
        change: 'added',
        conflict: false,
        reason: null,
      });
    }
  }

  return { actions, conflicts, filesToRestore, files };
}

function filterSnapshotRestorePlan(
  plan: SnapshotRestorePlan,
  selectedPaths: Set<string>,
): SnapshotRestorePlan {
  if (selectedPaths.size === 0) {
    return { actions: [], conflicts: [], filesToRestore: 0, files: [] };
  }
  const selected = [...selectedPaths];
  const actions = plan.actions.filter((action) => {
    if (action.type === 'file' || action.type === 'symlink' || action.type === 'remove') {
      return selectedPaths.has(action.path);
    }
    return selected.some(
      (selectedPath) =>
        selectedPath === action.path || selectedPath.startsWith(`${action.path}/`),
    );
  });
  const files = plan.files.filter((file) => selectedPaths.has(file.path));
  const conflicts = files
    .filter((file) => file.conflict)
    .map((file) => ({
      path: file.path,
      reason: file.reason ?? 'This file conflicts with the checkpoint and was kept.',
    }));
  return {
    actions,
    conflicts,
    filesToRestore: files.filter((file) => !file.conflict).length,
    files,
  };
}

async function applySnapshotRestorePlan(
  projectReal: string,
  plan: SnapshotRestorePlan,
): Promise<RestoreCheckpointResult> {
  let restoredFiles = 0;
  const conflicts = [...plan.conflicts];

  for (const action of plan.actions) {
    const absolutePath = absoluteFromRelative(projectReal, action.path);
    try {
      if (action.type === 'directory') {
        if (action.replace) await removeCurrentPath(absolutePath);
        await fs.mkdir(absolutePath, { recursive: true, mode: action.mode });
        try {
          await fs.chmod(absolutePath, action.mode & 0o777);
        } catch {
          // Mode preservation is best effort.
        }
      } else if (action.type === 'file') {
        await removeCurrentPath(absolutePath);
        const data = Buffer.from(action.contentBase64, 'base64');
        await writeFileAtomic(absolutePath, data, action.mode);
        restoredFiles += 1;
      } else if (action.type === 'symlink') {
        await removeCurrentPath(absolutePath);
        await fs.mkdir(path.dirname(absolutePath), { recursive: true });
        await fs.symlink(action.linkTarget, absolutePath);
        restoredFiles += 1;
      } else if (action.type === 'remove') {
        const currentKind = await lstatKind(absolutePath);
        if (currentKind === null) continue;
        await removeCurrentPath(absolutePath);
        restoredFiles += 1;
      } else if (action.type === 'rmdir') {
        try {
          await fs.rmdir(absolutePath);
        } catch (error) {
          if (
            !isNodeError(error, 'ENOENT') &&
            !isNodeError(error, 'ENOTDIR') &&
            !isNodeError(error, 'ENOTEMPTY') &&
            !isNodeError(error, 'EEXIST')
          ) {
            throw error;
          }
        }
      }
    } catch (error) {
      conflicts.push({
        path: action.path,
        reason: error instanceof Error ? error.message : 'Could not restore this path',
      });
    }
  }

  return { restoredFiles, conflicts };
}

function recordFileChange(before: PathState, current: PathState): CheckpointFileChange {
  if (current.exists && !before.exists) return 'added';
  if (!current.exists && before.exists) return 'deleted';
  return 'modified';
}

async function previewRecordCheckpoint(
  projectRoot: string,
  directory: string,
  names: string[],
): Promise<{
  restoredFiles: number;
  conflicts: CheckpointConflict[];
  files: CheckpointPreviewFile[];
}> {
  const simulated = new Map<string, PathState>();
  const conflicts: CheckpointConflict[] = [];
  const fileMap = new Map<string, CheckpointPreviewFile>();
  let restoredFiles = 0;
  const addFile = (file: CheckpointPreviewFile): void => {
    if (!fileMap.has(file.path)) fileMap.set(file.path, file);
  };

  for (const name of names) {
    let record: CheckpointRecord;
    try {
      record = JSON.parse(await fs.readFile(path.join(directory, name), 'utf8')) as CheckpointRecord;
    } catch {
      const reason = 'The checkpoint record is unreadable';
      conflicts.push({ path: name, reason });
      addFile({ path: name, change: 'modified', conflict: true, reason });
      continue;
    }
    if (!record.after) {
      const reason = 'The checkpoint record was not completed';
      conflicts.push({ path: record.path, reason });
      addFile({
        path: record.path,
        change: record.before.exists ? 'modified' : 'added',
        conflict: true,
        reason,
      });
      continue;
    }
    try {
      const resolved = await resolveWorkspacePath(projectRoot, record.path, {
        followFinalSymlink: false,
        mustExist: false,
        allowRoot: false,
      });
      let current = simulated.get(record.path);
      if (!current) {
        current = await stateFromAbsolute(resolved.absolutePath, false);
        simulated.set(record.path, current);
      }
      const change = recordFileChange(record.before, current);
      if (!statesMatch(current, record.after)) {
        const reason = 'The file was changed after the AI edit; your change was preserved';
        conflicts.push({ path: record.path, reason });
        addFile({ path: record.path, change, conflict: true, reason });
        continue;
      }
      simulated.set(record.path, record.before);
      restoredFiles += 1;
      addFile({ path: record.path, change, conflict: false, reason: null });
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Could not restore the file';
      conflicts.push({ path: record.path, reason });
      addFile({ path: record.path, change: 'modified', conflict: true, reason });
    }
  }

  return { restoredFiles, conflicts, files: [...fileMap.values()] };
}

export async function createCheckpointSnapshot(
  workspaceRoot: string,
  projectId: string,
  checkpointId: string,
): Promise<CreateCheckpointSnapshotResult> {
  const validProjectId = validateProjectId(projectId);
  validateCheckpointId(checkpointId);
  return withProjectLock(validProjectId, async () => {
    const projectRoot = await ensureProjectDirectory(workspaceRoot, validProjectId);
    const projectReal = await fs.realpath(projectRoot);
    const matchers = await loadIgnoreMatchers(projectReal);
    const entries: SnapshotEntry[] = [];
    const budget: SnapshotBudget = { entries: 0, bytes: 0, totalFiles: 0 };
    await collectSnapshotEntries(projectReal, '', entries, budget, matchers, 0);
    const createdAt = Date.now();
    const snapshot: CheckpointSnapshot = {
      version: 1,
      id: checkpointId,
      createdAt,
      fileCount: budget.totalFiles,
      totalBytes: budget.bytes,
      entries,
    };
    const directory = checkpointDirectory(workspaceRoot, validProjectId, checkpointId);
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    try {
      await writeJsonAtomic(path.join(directory, 'snapshot.json'), snapshot);
      await writeJsonAtomic(path.join(directory, 'snapshot-meta.json'), {
        version: 1,
        id: checkpointId,
        kind: 'snapshot',
        createdAt,
        fileCount: budget.totalFiles,
        totalBytes: budget.bytes,
      });
      await writeJsonAtomic(path.join(directory, 'user-edits.json'), {
        version: 1,
        paths: [],
      } satisfies UserEditsFile);
    } catch (error) {
      await fs.rm(directory, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
    return {
      id: checkpointId,
      createdAt,
      fileCount: budget.totalFiles,
      totalBytes: budget.bytes,
    };
  });
}

export async function recordUserEdits(
  workspaceRoot: string,
  projectId: string,
  relativePaths: string[],
): Promise<void> {
  const normalizedPaths: string[] = [];
  for (const relativePath of relativePaths) {
    if (!relativePath) continue;
    try {
      const normalized = normalizeWorkspacePath(relativePath, false);
      if (normalized) normalizedPaths.push(normalized);
    } catch {
      // Skip malformed paths.
    }
  }
  if (normalizedPaths.length === 0) return;

  let projectIdSafe: string;
  try {
    projectIdSafe = validateProjectId(projectId);
  } catch {
    return;
  }
  try {
    const root = checkpointStateRoot(workspaceRoot, projectIdSafe);
    let names: string[];
    try {
      names = await fs.readdir(root);
    } catch {
      return;
    }
    for (const name of names) {
      if (!CHECKPOINT_ID_PATTERN.test(name)) continue;
      const directory = path.join(root, name);
      try {
        const snapshot = await fs.stat(path.join(directory, 'snapshot.json'));
        if (!snapshot.isFile()) continue;
        const editsPath = path.join(directory, 'user-edits.json');
        let current: UserEditsFile = { version: 1, paths: [] };
        try {
          const raw = await fs.readFile(editsPath, 'utf8');
          const parsed = JSON.parse(raw) as unknown;
          if (!isRecord(parsed)) continue;
          const parsedPaths = parsed.paths;
          if (!Array.isArray(parsedPaths)) continue;
          current = {
            version: 1,
            paths: parsedPaths.filter((item): item is string => typeof item === 'string'),
          };
        } catch (error) {
          if (!isNodeError(error, 'ENOENT')) continue;
        }
        const existing = new Set(current.paths);
        let changed = false;
        for (const relativePath of normalizedPaths) {
          if (!existing.has(relativePath)) {
            existing.add(relativePath);
            changed = true;
          }
        }
        if (changed) {
          await writeJsonAtomic(editsPath, {
            version: 1,
            paths: [...existing],
          } satisfies UserEditsFile);
        }
      } catch {
        // Best effort: a missing or unreadable checkpoint must not block user edits.
      }
    }
  } catch {
    // Best effort.
  }
}

export async function previewCheckpoint(
  workspaceRoot: string,
  projectId: string,
  checkpointId: string,
): Promise<CheckpointPreviewResult> {
  const validProjectId = validateProjectId(projectId);
  validateCheckpointId(checkpointId);
  return withProjectLock(validProjectId, async () => {
    const projectRoot = await ensureProjectDirectory(workspaceRoot, validProjectId);
    const directory = checkpointDirectory(workspaceRoot, validProjectId, checkpointId);
    const snapshot = await loadSnapshot(directory);
    if (snapshot) {
      const projectReal = await fs.realpath(projectRoot);
      const userPaths = await readUserEdits(directory);
      const plan = await buildSnapshotRestorePlan(projectReal, snapshot, userPaths);
      return {
        checkpointId,
        kind: 'snapshot',
        hasChanges: plan.actions.length > 0,
        filesToRestore: plan.filesToRestore,
        files: [...plan.files].sort((left, right) => left.path.localeCompare(right.path)),
        conflicts: plan.conflicts,
      };
    }
    const names = await readRecordNames(directory, true);
    if (names === null) {
      throw new RunnerError(404, 'CHECKPOINT_NOT_FOUND', 'Checkpoint was not found');
    }
    if (names.length === 0) {
      return {
        checkpointId,
        kind: 'empty',
        hasChanges: false,
        filesToRestore: 0,
        files: [],
        conflicts: [],
      };
    }
    const preview = await previewRecordCheckpoint(projectRoot, directory, names);
    return {
      checkpointId,
      kind: 'changes',
      hasChanges: preview.restoredFiles > 0,
      filesToRestore: preview.restoredFiles,
      files: [...preview.files].sort((left, right) => left.path.localeCompare(right.path)),
      conflicts: preview.conflicts,
    };
  });
}

function normalizeSelectedPaths(paths: string[] | undefined): Set<string> | null {
  if (paths === undefined) return null;
  const selected = new Set<string>();
  for (const rawPath of paths) {
    const normalized = normalizeWorkspacePath(rawPath, false);
    if (normalized) selected.add(normalized);
  }
  return selected;
}

export async function restoreCheckpoint(
  workspaceRoot: string,
  projectId: string,
  checkpointId: string,
  options: { paths?: string[] } = {},
): Promise<RestoreCheckpointResult> {
  const validProjectId = validateProjectId(projectId);
  validateCheckpointId(checkpointId);
  const selectedPaths = normalizeSelectedPaths(options.paths);
  return withProjectLock(validProjectId, async () => {
    const projectRoot = await ensureProjectDirectory(workspaceRoot, validProjectId);
    const directory = checkpointDirectory(workspaceRoot, validProjectId, checkpointId);
    const snapshot = await loadSnapshot(directory);
    if (snapshot) {
      const projectReal = await fs.realpath(projectRoot);
      const userPaths = await readUserEdits(directory);
      const fullPlan = await buildSnapshotRestorePlan(projectReal, snapshot, userPaths);
      const plan = selectedPaths
        ? filterSnapshotRestorePlan(fullPlan, selectedPaths)
        : fullPlan;
      return applySnapshotRestorePlan(projectReal, plan);
    }
    const names = await readRecordNames(directory, true);
    if (names === null) {
      throw new RunnerError(404, 'CHECKPOINT_NOT_FOUND', 'Checkpoint was not found');
    }
    if (names.length === 0) {
      throw new RunnerError(404, 'CHECKPOINT_EMPTY', 'This checkpoint has no recorded file changes');
    }

    let restoredFiles = 0;
    const conflicts: CheckpointConflict[] = [];

    for (const name of names) {
      let record: CheckpointRecord;
      try {
        record = JSON.parse(await fs.readFile(path.join(directory, name), 'utf8')) as CheckpointRecord;
      } catch {
        if (selectedPaths) continue;
        conflicts.push({ path: name, reason: 'The checkpoint record is unreadable' });
        continue;
      }
      if (selectedPaths) {
        let normalizedPath: string | null = null;
        try {
          normalizedPath = normalizeWorkspacePath(record.path, false);
        } catch {
          normalizedPath = null;
        }
        if (!normalizedPath || !selectedPaths.has(normalizedPath)) continue;
      }
      if (!record.after) {
        conflicts.push({ path: record.path, reason: 'The checkpoint record was not completed' });
        continue;
      }
      try {
        const resolved = await resolveWorkspacePath(projectRoot, record.path, {
          followFinalSymlink: false,
          mustExist: false,
          allowRoot: false,
        });
        const current = await stateFromAbsolute(resolved.absolutePath, false);
        if (!statesMatch(current, record.after)) {
          conflicts.push({
            path: record.path,
            reason: 'The file was changed after the AI edit; your change was preserved',
          });
          continue;
        }
        await restoreBeforeState(resolved.absolutePath, record.before);
        restoredFiles += 1;
      } catch (error) {
        conflicts.push({
          path: record.path,
          reason: error instanceof Error ? error.message : 'Could not restore the file',
        });
      }
    }

    return { restoredFiles, conflicts };
  });
}

export async function createEmptyCheckpointMarker(
  workspaceRoot: string,
  projectId: string,
  checkpointId: string,
): Promise<void> {
  const directory = checkpointDirectory(workspaceRoot, projectId, checkpointId);
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  await fs.writeFile(
    path.join(directory, 'manifest.json'),
    JSON.stringify({ version: 1, id: checkpointId, createdAt: Date.now() }),
    { mode: 0o600 },
  );
}
