import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { LIMITS } from '@rumecode/shared';
import {
  normalizeWorkspacePath,
  resolveWorkspacePath,
  workspaceRelative,
} from '@rumecode/security';
import { RunnerError, isNodeError } from './errors';
import { isAiIgnored, loadIgnoreMatchers, type IgnoreMatchers } from './ignore';
import { ensureProjectDirectory, validateProjectId } from './workspace';
import { withProjectLock } from './lock';
import { recordUserEdits, withCheckpointOperation, withTwoPathCheckpoint } from './checkpoints';
import type { FileMode, MutationResult, WriteFileResult } from './file-types';

function assertContentSize(content: string): void {
  if (Buffer.byteLength(content, 'utf8') > LIMITS.fileWriteBytes) {
    throw new RunnerError(
      413,
      'FILE_TOO_LARGE',
      `The content exceeds the ${LIMITS.fileWriteBytes}-byte write limit.`,
    );
  }
}

async function assertAiAllowed(
  matchers: IgnoreMatchers,
  projectRoot: string,
  mode: FileMode,
  relativePath: string,
  absolutePath: string,
  isDirectory: boolean,
): Promise<void> {
  if (mode !== 'ai') return;
  const realRoot = await fs.realpath(projectRoot);
  const actualRelative = workspaceRelative(realRoot, absolutePath);
  if (
    isAiIgnored(matchers, relativePath, isDirectory) ||
    (actualRelative && isAiIgnored(matchers, actualRelative, isDirectory))
  ) {
    throw new RunnerError(403, 'FILE_IGNORED', 'This path is excluded from AI context');
  }
}

async function lstatOrNull(absolutePath: string) {
  try {
    return await fs.lstat(absolutePath);
  } catch (error) {
    if (isNodeError(error, 'ENOENT')) return null;
    throw error;
  }
}

export async function writeBufferAtomic(
  absolutePath: string,
  data: Buffer,
  mode: number,
): Promise<void> {
  const directory = path.dirname(absolutePath);
  await fs.mkdir(directory, { recursive: true });
  const temporary = path.join(
    directory,
    `.rumecode-write-${randomBytes(6).toString('hex')}.tmp`,
  );
  try {
    await fs.writeFile(temporary, data, { mode });
    await fs.rename(temporary, absolutePath);
    try {
      await fs.chmod(absolutePath, mode & 0o777);
    } catch {
      // Preserve mode when possible; Docker bind mounts may disallow chmod.
    }
  } catch (error) {
    await fs.rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

export async function writeFile(
  workspaceRoot: string,
  projectId: string,
  input: {
    path: string;
    content: string;
    mode: FileMode;
    overwrite: boolean;
    checkpointId?: string | null;
  },
): Promise<WriteFileResult> {
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  return withProjectLock(projectId, async () => {
    const matchers = input.mode === 'ai' ? await loadIgnoreMatchers(projectRoot) : null;
    assertContentSize(input.content);
    const relative = normalizeWorkspacePath(input.path, false);
    const resolved = await resolveWorkspacePath(projectRoot, relative, {
      followFinalSymlink: true,
      mustExist: false,
      allowRoot: false,
    });
    const actualRelative = workspaceRelative(resolved.realRoot, resolved.absolutePath);
    if (!actualRelative) throw new RunnerError(400, 'INVALID_PATH', 'A file path is required');
    if (input.mode === 'ai' && matchers) {
      await assertAiAllowed(matchers, projectRoot, input.mode, relative, resolved.absolutePath, false);
    }
    const existing = await lstatOrNull(resolved.absolutePath);
    if (existing && existing.isDirectory() && !existing.isSymbolicLink()) {
      throw new RunnerError(409, 'PATH_IS_DIRECTORY', 'A directory already exists at this path');
    }
    if (existing && !input.overwrite) {
      throw new RunnerError(409, 'FILE_EXISTS', 'The file already exists');
    }
    const fileMode = existing && existing.isFile() ? existing.mode & 0o777 : 0o644;
    const created = !existing;
    return withCheckpointOperation(
      workspaceRoot,
      projectId,
      input.checkpointId,
      actualRelative,
      async () => {
        await writeBufferAtomic(resolved.absolutePath, Buffer.from(input.content, 'utf8'), fileMode);
        const stat = await fs.stat(resolved.absolutePath);
        if (input.mode === 'user') {
          await recordUserEdits(workspaceRoot, projectId, [actualRelative]);
        }
        return {
          path: relative,
          created,
          size: stat.size,
          modifiedAt: Math.round(stat.mtimeMs),
        };
      },
    );
  });
}

async function decodeExistingTextFile(absolutePath: string): Promise<string> {
  const stat = await fs.stat(absolutePath);
  if (!stat.isFile()) throw new RunnerError(400, 'NOT_A_FILE', 'The path is not a regular file');
  if (stat.size > LIMITS.fileReadBytes) {
    throw new RunnerError(413, 'FILE_TOO_LARGE', 'The file is too large to edit directly.');
  }
  const buffer = await fs.readFile(absolutePath);
  if (buffer.includes(0)) throw new RunnerError(415, 'BINARY_FILE', 'The file is binary.');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    throw new RunnerError(415, 'BINARY_FILE', 'The file is not valid UTF-8 text.');
  }
}

export async function writeBinaryFile(
  workspaceRoot: string,
  projectId: string,
  input: {
    path: string;
    data: Buffer;
    mode: FileMode;
    overwrite: boolean;
    checkpointId?: string | null;
  },
): Promise<WriteFileResult> {
  if (input.data.length > LIMITS.maxUploadBytes) {
    throw new RunnerError(413, 'FILE_TOO_LARGE', 'The uploaded file is too large.');
  }
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  return withProjectLock(projectId, async () => {
    const relative = normalizeWorkspacePath(input.path, false);
    const resolved = await resolveWorkspacePath(projectRoot, relative, {
      followFinalSymlink: true,
      mustExist: false,
      allowRoot: false,
    });
    const actualRelative = workspaceRelative(resolved.realRoot, resolved.absolutePath);
    if (!actualRelative) throw new RunnerError(400, 'INVALID_PATH', 'A file path is required');
    if (input.mode === 'ai') {
      const matchers = await loadIgnoreMatchers(projectRoot);
      await assertAiAllowed(matchers, projectRoot, input.mode, relative, resolved.absolutePath, false);
    }
    const existing = await lstatOrNull(resolved.absolutePath);
    if (existing && existing.isDirectory() && !existing.isSymbolicLink()) {
      throw new RunnerError(409, 'PATH_IS_DIRECTORY', 'A directory already exists at this path');
    }
    if (existing && !input.overwrite) {
      throw new RunnerError(409, 'FILE_EXISTS', 'The file already exists');
    }
    const fileMode = existing && existing.isFile() ? existing.mode & 0o777 : 0o644;
    return withCheckpointOperation(
      workspaceRoot,
      projectId,
      input.checkpointId,
      actualRelative,
      async () => {
        await writeBufferAtomic(resolved.absolutePath, input.data, fileMode);
        const stat = await fs.stat(resolved.absolutePath);
        if (input.mode === 'user') {
          await recordUserEdits(workspaceRoot, projectId, [actualRelative]);
        }
        return {
          path: relative,
          created: !existing,
          size: stat.size,
          modifiedAt: Math.round(stat.mtimeMs),
        };
      },
    );
  });
}

export async function editFile(
  workspaceRoot: string,
  projectId: string,
  input: {
    path: string;
    oldString: string;
    newString: string;
    replaceAll: boolean;
    mode: FileMode;
    checkpointId?: string | null;
  },
): Promise<WriteFileResult & { replacements: number }> {
  if (!input.oldString) {
    throw new RunnerError(400, 'INVALID_EDIT', 'old_string must not be empty');
  }
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  return withProjectLock(projectId, async () => {
    const relative = normalizeWorkspacePath(input.path, false);
    const resolved = await resolveWorkspacePath(projectRoot, relative, {
      followFinalSymlink: true,
      mustExist: true,
      allowRoot: false,
    });
    const matchers = input.mode === 'ai' ? await loadIgnoreMatchers(projectRoot) : null;
    if (matchers) {
      await assertAiAllowed(matchers, projectRoot, input.mode, relative, resolved.absolutePath, false);
    }
    const actualRelative = workspaceRelative(resolved.realRoot, resolved.absolutePath);
    const original = await decodeExistingTextFile(resolved.absolutePath);
    const first = original.indexOf(input.oldString);
    if (first === -1) {
      throw new RunnerError(409, 'EDIT_NOT_FOUND', 'The exact old_string was not found in the file.');
    }
    let occurrences = 0;
    let cursor = 0;
    while (cursor <= original.length) {
      const found = original.indexOf(input.oldString, cursor);
      if (found === -1) break;
      occurrences += 1;
      cursor = found + input.oldString.length;
    }
    if (!input.replaceAll && occurrences > 1) {
      throw new RunnerError(
        409,
        'EDIT_AMBIGUOUS',
        `old_string matched ${occurrences} times. Include more context or use replace_all.`,
      );
    }
    const updated = input.replaceAll
      ? original.split(input.oldString).join(input.newString)
      : original.slice(0, first) + input.newString + original.slice(first + input.oldString.length);
    assertContentSize(updated);
    if (updated === original) {
      const stat = await fs.stat(resolved.absolutePath);
      return {
        path: relative,
        created: false,
        size: stat.size,
        modifiedAt: Math.round(stat.mtimeMs),
        replacements: occurrences,
      };
    }
    const statBefore = await fs.lstat(resolved.absolutePath);
    const fileMode = statBefore.mode & 0o777;
    return withCheckpointOperation(
      workspaceRoot,
      projectId,
      input.checkpointId,
      actualRelative,
      async () => {
        await writeBufferAtomic(resolved.absolutePath, Buffer.from(updated, 'utf8'), fileMode);
        const stat = await fs.stat(resolved.absolutePath);
        if (input.mode === 'user') {
          await recordUserEdits(workspaceRoot, projectId, [actualRelative]);
        }
        return {
          path: relative,
          created: false,
          size: stat.size,
          modifiedAt: Math.round(stat.mtimeMs),
          replacements: occurrences,
        };
      },
    );
  });
}

export async function deletePath(
  workspaceRoot: string,
  projectId: string,
  input: {
    path: string;
    recursive: boolean;
    mode: FileMode;
    checkpointId?: string | null;
  },
): Promise<MutationResult> {
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  return withProjectLock(projectId, async () => {
    const relative = normalizeWorkspacePath(input.path, false);
    const resolved = await resolveWorkspacePath(projectRoot, relative, {
      followFinalSymlink: false,
      mustExist: true,
      allowRoot: false,
    });
    const actualRelative = workspaceRelative(resolved.realRoot, resolved.absolutePath);
    if (input.mode === 'ai') {
      const matchers = await loadIgnoreMatchers(projectRoot);
      await assertAiAllowed(matchers, projectRoot, input.mode, relative, resolved.absolutePath, false);
    }
    const stat = await fs.lstat(resolved.absolutePath);
    if (stat.isDirectory() && !stat.isSymbolicLink() && !input.recursive) {
      const children = await fs.readdir(resolved.absolutePath);
      if (children.length > 0) {
        throw new RunnerError(
          409,
          'DIRECTORY_NOT_EMPTY',
          'The directory is not empty. Pass recursive=true to delete it.',
        );
      }
    }
    return withCheckpointOperation(
      workspaceRoot,
      projectId,
      input.checkpointId,
      actualRelative,
      async () => {
        if (stat.isDirectory() && !stat.isSymbolicLink()) {
          await fs.rm(resolved.absolutePath, { recursive: input.recursive, force: false });
        } else {
          await fs.unlink(resolved.absolutePath);
        }
        if (input.mode === 'user') {
          await recordUserEdits(workspaceRoot, projectId, [actualRelative]);
        }
        return { path: relative, recursive: input.recursive };
      },
    );
  });
}

async function moveAcrossDevices(source: string, destination: string): Promise<void> {
  const stat = await fs.lstat(source);
  if (stat.isSymbolicLink()) {
    const target = await fs.readlink(source);
    await fs.symlink(target, destination);
    await fs.unlink(source);
    return;
  }
  await fs.cp(source, destination, {
    recursive: stat.isDirectory(),
    force: false,
    errorOnExist: true,
    dereference: false,
  });
  await fs.rm(source, { recursive: stat.isDirectory(), force: false });
}

export async function movePath(
  workspaceRoot: string,
  projectId: string,
  input: {
    from: string;
    to: string;
    mode: FileMode;
    checkpointId?: string | null;
  },
): Promise<MutationResult> {
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  return withProjectLock(projectId, async () => {
    const fromRelative = normalizeWorkspacePath(input.from, false);
    const toRelative = normalizeWorkspacePath(input.to, false);
    const source = await resolveWorkspacePath(projectRoot, fromRelative, {
      followFinalSymlink: false,
      mustExist: true,
      allowRoot: false,
    });
    const destination = await resolveWorkspacePath(projectRoot, toRelative, {
      followFinalSymlink: false,
      mustExist: false,
      allowRoot: false,
    });
    if (await lstatOrNull(destination.absolutePath)) {
      throw new RunnerError(409, 'FILE_EXISTS', 'The destination already exists');
    }
    const sourceStats = await fs.lstat(source.absolutePath);
    if (
      sourceStats.isDirectory() &&
      !sourceStats.isSymbolicLink() &&
      (destination.absolutePath === source.absolutePath ||
        destination.absolutePath.startsWith(`${source.absolutePath}${path.sep}`))
    ) {
      throw new RunnerError(400, 'INVALID_MOVE', 'A directory cannot be moved inside itself');
    }
    if (input.mode === 'ai') {
      const matchers = await loadIgnoreMatchers(projectRoot);
      await assertAiAllowed(matchers, projectRoot, input.mode, fromRelative, source.absolutePath, false);
      await assertAiAllowed(matchers, projectRoot, input.mode, toRelative, destination.absolutePath, false);
    }
    const fromActual = workspaceRelative(source.realRoot, source.absolutePath);
    const toActual = workspaceRelative(destination.realRoot, destination.absolutePath);
    return withTwoPathCheckpoint(
      workspaceRoot,
      projectId,
      input.checkpointId,
      fromActual,
      toActual,
      async () => {
        await fs.mkdir(path.dirname(destination.absolutePath), { recursive: true });
        try {
          await fs.rename(source.absolutePath, destination.absolutePath);
        } catch (error) {
          if (!isNodeError(error, 'EXDEV')) throw error;
          await moveAcrossDevices(source.absolutePath, destination.absolutePath);
        }
        if (input.mode === 'user') {
          await recordUserEdits(workspaceRoot, projectId, [fromActual, toActual]);
        }
        return { path: fromRelative, from: fromRelative, to: toRelative };
      },
    );
  });
}

export async function copyPath(
  workspaceRoot: string,
  projectId: string,
  input: {
    source: string;
    destination: string;
    mode: FileMode;
    checkpointId?: string | null;
  },
): Promise<MutationResult> {
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  return withProjectLock(projectId, async () => {
    const sourceRelative = normalizeWorkspacePath(input.source, false);
    const destinationRelative = normalizeWorkspacePath(input.destination, false);
    const source = await resolveWorkspacePath(projectRoot, sourceRelative, {
      followFinalSymlink: false,
      mustExist: true,
      allowRoot: false,
    });
    const destination = await resolveWorkspacePath(projectRoot, destinationRelative, {
      followFinalSymlink: false,
      mustExist: false,
      allowRoot: false,
    });
    if (await lstatOrNull(destination.absolutePath)) {
      throw new RunnerError(409, 'FILE_EXISTS', 'The destination already exists');
    }
    const sourceStat = await fs.lstat(source.absolutePath);
    if (
      sourceStat.isDirectory() &&
      !sourceStat.isSymbolicLink() &&
      (destination.absolutePath === source.absolutePath ||
        destination.absolutePath.startsWith(`${source.absolutePath}${path.sep}`))
    ) {
      throw new RunnerError(400, 'INVALID_COPY', 'A directory cannot be copied inside itself');
    }
    if (input.mode === 'ai') {
      const matchers = await loadIgnoreMatchers(projectRoot);
      await assertAiAllowed(matchers, projectRoot, input.mode, sourceRelative, source.absolutePath, false);
      await assertAiAllowed(
        matchers,
        projectRoot,
        input.mode,
        destinationRelative,
        destination.absolutePath,
        false,
      );
    }
    const destinationActual = workspaceRelative(destination.realRoot, destination.absolutePath);
    return withCheckpointOperation(
      workspaceRoot,
      projectId,
      input.checkpointId,
      destinationActual,
      async () => {
        await fs.mkdir(path.dirname(destination.absolutePath), { recursive: true });
        await fs.cp(source.absolutePath, destination.absolutePath, {
          recursive: true,
          force: false,
          errorOnExist: true,
          dereference: false,
          preserveTimestamps: true,
        });
        if (input.mode === 'user') {
          await recordUserEdits(workspaceRoot, projectId, [destinationActual]);
        }
        return {
          path: destinationRelative,
          from: sourceRelative,
          to: destinationRelative,
          copied: true,
          recursive: sourceStat.isDirectory(),
        };
      },
    );
  });
}

export async function createDirectory(
  workspaceRoot: string,
  projectId: string,
  input: {
    path: string;
    mode: FileMode;
    checkpointId?: string | null;
  },
): Promise<MutationResult & { created: boolean }> {
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  return withProjectLock(projectId, async () => {
    const relative = normalizeWorkspacePath(input.path, false);
    const resolved = await resolveWorkspacePath(projectRoot, relative, {
      followFinalSymlink: true,
      mustExist: false,
      allowRoot: false,
    });
    const existing = await lstatOrNull(resolved.absolutePath);
    if (existing) {
      if (existing.isDirectory()) return { path: relative, created: false };
      throw new RunnerError(409, 'FILE_EXISTS', 'A file already exists at this path');
    }
    if (input.mode === 'ai') {
      const matchers = await loadIgnoreMatchers(projectRoot);
      await assertAiAllowed(
        matchers,
        projectRoot,
        input.mode,
        relative,
        resolved.absolutePath,
        true,
      );
    }
    const actualRelative = workspaceRelative(resolved.realRoot, resolved.absolutePath);
    return withCheckpointOperation(
      workspaceRoot,
      projectId,
      input.checkpointId,
      actualRelative,
      async () => {
        await fs.mkdir(resolved.absolutePath, { recursive: true });
        if (input.mode === 'user') {
          await recordUserEdits(workspaceRoot, projectId, [actualRelative]);
        }
        return { path: relative, created: true };
      },
    );
  });
}

