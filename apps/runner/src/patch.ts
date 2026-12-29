import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { applyPatches } from 'diff';
import { LIMITS } from '@rumecode/shared';
import {
  isPathInside,
  normalizeWorkspacePath,
  resolveWorkspacePath,
  workspaceRelative,
} from '@rumecode/security';
import { RunnerError, isNodeError } from './errors';
import { isAiIgnored, loadIgnoreMatchers } from './ignore';
import { ensureProjectDirectory, validateProjectId } from './workspace';
import { withProjectLock } from './lock';
import {
  beginCheckpointOperation,
  finishCheckpointOperation,
  recordUserEdits,
  type BeginCheckpointOperation,
} from './checkpoints';
import { writeBufferAtomic } from './file-write';
import type { FileMode } from './file-types';

interface PendingPatchAction {
  delete: boolean;
  content?: string;
  mode?: number;
}

function stripPatchPrefix(value: string | undefined): string | null {
  if (!value) return null;
  if (value === '/dev/null') return null;
  let result = value.trim().replace(/^"(.*)"$/, '$1');
  if (result.startsWith('a/') || result.startsWith('b/')) result = result.slice(2);
  return result;
}

function decodeText(buffer: Buffer): string {
  if (buffer.includes(0)) throw new RunnerError(415, 'BINARY_FILE', 'The patched file is binary.');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    throw new RunnerError(415, 'BINARY_FILE', 'The patched file is not valid UTF-8 text.');
  }
}

function safeSyncRead(projectReal: string, relativePath: string): { content: string; actualRelative: string } {
  const normalized = normalizeWorkspacePath(relativePath, false);
  const lexical = path.resolve(projectReal, normalized);
  if (!isPathInside(projectReal, lexical)) {
    throw new RunnerError(400, 'PATH_ESCAPE', 'The patch path escapes the project workspace.');
  }
  let real: string;
  try {
    real = fsSync.realpathSync(lexical);
  } catch (error) {
    if (isNodeError(error, 'ENOENT')) throw new RunnerError(404, 'NOT_FOUND', `File not found: ${normalized}`);
    throw error;
  }
  if (!isPathInside(projectReal, real)) {
    throw new RunnerError(400, 'PATH_ESCAPE', 'The patched file is a symlink outside the project.');
  }
  const stat = fsSync.statSync(real);
  if (!stat.isFile()) throw new RunnerError(400, 'NOT_A_FILE', `${normalized} is not a file.`);
  if (stat.size > LIMITS.projectFileMaxBytes) {
    throw new RunnerError(413, 'FILE_TOO_LARGE', `${normalized} is too large to patch.`);
  }
  const actualRelative = workspaceRelative(projectReal, real);
  return { content: decodeText(fsSync.readFileSync(real)), actualRelative };
}

function modeFromGitMode(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const suffix = value.slice(-3);
  const parsed = Number.parseInt(suffix, 8);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export interface ApplyPatchResult {
  changedFiles: number;
  changedPaths: string[];
}

export async function applyPatchOperation(
  workspaceRoot: string,
  projectId: string,
  input: {
    patch: string;
    mode: FileMode;
    checkpointId?: string | null;
  },
): Promise<ApplyPatchResult> {
  if (!input.patch.trim()) throw new RunnerError(400, 'EMPTY_PATCH', 'The patch is empty.');
  if (Buffer.byteLength(input.patch, 'utf8') > 600 * 1024) {
    throw new RunnerError(413, 'PATCH_TOO_LARGE', 'The patch exceeds 600 KB.');
  }
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  return withProjectLock(projectId, async () => {
    const projectReal = await fs.realpath(projectRoot);
    const matchers = input.mode === 'ai' ? await loadIgnoreMatchers(projectRoot) : null;
    const pending = new Map<string, PendingPatchAction>();

    const assertPathAllowed = (relativePath: string, actualRelative?: string): string => {
      const normalized = normalizeWorkspacePath(relativePath, false);
      if (matchers) {
        if (
          isAiIgnored(matchers, normalized, false) ||
          (actualRelative && isAiIgnored(matchers, actualRelative, false))
        ) {
          throw new RunnerError(403, 'FILE_IGNORED', `The patch touches an excluded file: ${normalized}`);
        }
      }
      return normalized;
    };

    await new Promise<void>((resolve, reject) => {
      try {
        applyPatches(input.patch, {
          loadFile(patchInfo, callback) {
            try {
              const extras = patchInfo as {
                isCreate?: boolean;
              };
              const oldName = stripPatchPrefix(patchInfo.oldFileName);
              const isCreate = extras.isCreate ?? !oldName;
              if (isCreate || !oldName) {
                callback(null, '');
                return;
              }
              const relative = assertPathAllowed(oldName);
              const source = safeSyncRead(projectReal, relative);
              assertPathAllowed(relative, source.actualRelative);
              callback(null, source.content);
            } catch (error) {
              callback(error instanceof Error ? error : new Error('Could not load file for patch'), '');
            }
          },
          patched(patchInfo, content, callback) {
            try {
              if (content === false) {
                callback(new Error('The patch could not be applied to the file'));
                return;
              }
              const extras = patchInfo as {
                isDelete?: boolean;
                isRename?: boolean;
                newMode?: string;
              };
              const oldRaw = stripPatchPrefix(patchInfo.oldFileName);
              const newRaw = stripPatchPrefix(patchInfo.newFileName);
              const isDelete = extras.isDelete ?? !newRaw;
              const isRename = extras.isRename ?? Boolean(oldRaw && newRaw && oldRaw !== newRaw);
              const mode = modeFromGitMode(extras.newMode);

              if (isDelete) {
                const target = oldRaw ?? newRaw;
                if (!target) throw new RunnerError(400, 'INVALID_PATCH', 'Delete patch has no path.');
                const relative = assertPathAllowed(target);
                pending.set(relative, { delete: true });
                callback(null);
                return;
              }

              const target = newRaw ?? oldRaw;
              if (!target) throw new RunnerError(400, 'INVALID_PATCH', 'Patch has no destination path.');
              const relative = assertPathAllowed(target);
              if (content.length > LIMITS.fileWriteBytes) {
                throw new RunnerError(413, 'FILE_TOO_LARGE', `Patched content for ${relative} is too large.`);
              }
              pending.set(relative, { delete: false, content, ...(mode !== undefined ? { mode } : {}) });

              if (isRename && oldRaw && oldRaw !== target) {
                const oldRelative = assertPathAllowed(oldRaw);
                if (!pending.has(oldRelative)) pending.set(oldRelative, { delete: true });
              }
              callback(null);
            } catch (error) {
              callback(error instanceof Error ? error : new Error('Could not prepare patched file'));
            }
          },
          complete(error) {
            if (error) reject(error instanceof Error ? error : new Error(String(error)));
            else resolve();
          },
        });
      } catch (error) {
        reject(error);
      }
    });

    if (pending.size === 0) throw new RunnerError(400, 'EMPTY_PATCH', 'The patch did not change any files.');

    // Preflight every path before touching the project so a rejected path cannot leave a partial patch.
    const plans: Array<{
      relative: string;
      actualRelative: string;
      absolutePath: string;
      action: PendingPatchAction;
      existingMode?: number;
    }> = [];

    for (const [rawRelative, action] of pending.entries()) {
      const relative = normalizeWorkspacePath(rawRelative, false);
      if (action.delete) {
        const resolved = await resolveWorkspacePath(projectRoot, relative, {
          followFinalSymlink: false,
          mustExist: true,
          allowRoot: false,
        });
        const actualRelative = workspaceRelative(resolved.realRoot, resolved.absolutePath);
        if (matchers) {
          if (isAiIgnored(matchers, relative, false) || isAiIgnored(matchers, actualRelative, false)) {
            throw new RunnerError(403, 'FILE_IGNORED', `The patch deletes an excluded file: ${relative}`);
          }
        }
        const stat = await fs.lstat(resolved.absolutePath);
        if (stat.isDirectory() && !stat.isSymbolicLink()) {
          throw new RunnerError(409, 'PATCH_DIRECTORY', 'Patches can only delete files.');
        }
        plans.push({ relative, actualRelative, absolutePath: resolved.absolutePath, action });
      } else {
        const resolved = await resolveWorkspacePath(projectRoot, relative, {
          followFinalSymlink: true,
          mustExist: false,
          allowRoot: false,
        });
        const actualRelative = workspaceRelative(resolved.realRoot, resolved.absolutePath);
        if (matchers) {
          if (isAiIgnored(matchers, relative, false) || isAiIgnored(matchers, actualRelative, false)) {
            throw new RunnerError(403, 'FILE_IGNORED', `The patch edits an excluded file: ${relative}`);
          }
        }
        let existingMode: number | undefined;
        let exists = false;
        try {
          const stat = await fs.lstat(resolved.absolutePath);
          exists = true;
          if (stat.isDirectory() && !stat.isSymbolicLink()) {
            throw new RunnerError(409, 'PATH_IS_DIRECTORY', `${relative} is a directory.`);
          }
          if (stat.isFile()) existingMode = stat.mode & 0o777;
        } catch (error) {
          if (!isNodeError(error, 'ENOENT')) throw error;
        }
        if (!exists && action.content === undefined) {
          throw new RunnerError(400, 'INVALID_PATCH', `No content for new file ${relative}`);
        }
        plans.push({
          relative,
          actualRelative,
          absolutePath: resolved.absolutePath,
          action,
          existingMode,
        });
      }
    }

    const checkpointOperations: BeginCheckpointOperation[] = [];
    if (input.checkpointId) {
      const seen = new Set<string>();
      for (const plan of plans) {
        if (seen.has(plan.actualRelative)) continue;
        seen.add(plan.actualRelative);
        checkpointOperations.push(
          await beginCheckpointOperation(
            workspaceRoot,
            projectId,
            input.checkpointId,
            plan.actualRelative,
          ),
        );
      }
    }

    const appliedActuals = new Set<string>();
    try {
      for (const plan of plans) {
        if (plan.action.delete) {
          await fs.unlink(plan.absolutePath);
        } else {
          const mode = plan.action.mode ?? plan.existingMode ?? 0o644;
          await writeBufferAtomic(plan.absolutePath, Buffer.from(plan.action.content ?? '', 'utf8'), mode);
        }
        appliedActuals.add(plan.actualRelative);
      }
    } finally {
      for (const operation of checkpointOperations) {
        try {
          await finishCheckpointOperation(workspaceRoot, projectId, operation);
        } catch {
          // The checkpoint stays pending; restore will preserve the current file and report a conflict.
        }
      }
      if (input.mode === 'user' && appliedActuals.size > 0) {
        await recordUserEdits(workspaceRoot, projectId, [...appliedActuals]);
      }
    }

    return {
      changedFiles: plans.length,
      changedPaths: plans.map((plan) => plan.relative),
    };
  });
}
