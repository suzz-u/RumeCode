import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  normalizeWorkspacePath,
  resolveWorkspacePath,
  workspaceRelative,
} from '@rumecode/security';
import { RunnerError, isNodeError } from './errors';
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

interface SnapshotBudget {
  entries: number;
  bytes: number;
  totalFiles: number;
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

async function writeRecord(filePath: string, record: CheckpointRecord): Promise<void> {
  const temporary = `${filePath}.${randomBytes(6).toString('hex')}.tmp`;
  await fs.writeFile(temporary, JSON.stringify(record), { mode: 0o600 });
  await fs.rename(temporary, filePath);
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
  try {
    return await operation();
  } finally {
    try {
      await finishCheckpointOperation(workspaceRoot, projectId, checkpoint);
    } catch (error) {
      if (!isNodeError(error, 'ENOENT')) throw error;
    }
  }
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
  try {
    return await operation();
  } finally {
    try {
      await finishCheckpointOperation(workspaceRoot, projectId, first);
      if (second) await finishCheckpointOperation(workspaceRoot, projectId, second);
    } catch (error) {
      if (!isNodeError(error, 'ENOENT')) throw error;
    }
  }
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

export interface CheckpointConflict {
  path: string;
  reason: string;
}

export interface RestoreCheckpointResult {
  restoredFiles: number;
  conflicts: CheckpointConflict[];
}

export async function restoreCheckpoint(
  workspaceRoot: string,
  projectId: string,
  checkpointId: string,
): Promise<RestoreCheckpointResult> {
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  const directory = checkpointDirectory(workspaceRoot, projectId, checkpointId);
  let names: string[];
  try {
    names = (await fs.readdir(directory)).filter((name) => /^\d{6}\.json$/.test(name)).sort().reverse();
  } catch (error) {
    if (isNodeError(error, 'ENOENT')) {
      throw new RunnerError(404, 'CHECKPOINT_NOT_FOUND', 'Checkpoint was not found');
    }
    throw error;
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
      conflicts.push({ path: name, reason: 'The checkpoint record is unreadable' });
      continue;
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
