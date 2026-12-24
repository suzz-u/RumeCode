import fs from 'node:fs/promises';
import path from 'node:path';
import { LIMITS } from '@rumecode/shared';
import {
  normalizeWorkspacePath,
  resolveWorkspacePath,
  workspaceRelative,
  isPathInside,
} from '@rumecode/security';
import { RunnerError, isNodeError } from './errors';
import {
  loadIgnoreMatchers,
  isAiIgnored,
  isDefaultIgnored,
  type IgnoreMatchers,
} from './ignore';
import { ensureProjectDirectory, validateProjectId } from './workspace';
import type {
  FileMode,
  FileNode,
  FileNodeType,
  FileInfoResult,
  ListDirectoryResult,
  ReadFileResult,
} from './file-types';

const MAX_DIRECTORY_DEPTH = 3;
const MAX_READ_LINES = 2000;

interface DirectoryBudget {
  entries: number;
  truncated: boolean;
}

function lineCount(text: string): number {
  if (!text) return 0;
  return text.split('\n').length;
}

function decodeUtf8OrNull(buffer: Buffer): string | null {
  if (buffer.includes(0)) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return null;
  }
}

function nodeTypeFromStat(stat: { isDirectory(): boolean; isSymbolicLink(): boolean }): FileNodeType {
  if (stat.isSymbolicLink()) return 'symlink';
  if (stat.isDirectory()) return 'directory';
  return 'file';
}

function shouldSkipEntry(
  matchers: IgnoreMatchers,
  relativePath: string,
  isDirectory: boolean,
  mode: FileMode,
  showIgnored: boolean,
): boolean {
  if (mode === 'ai') return isAiIgnored(matchers, relativePath, isDirectory);
  if (showIgnored) return false;
  return isDefaultIgnored(matchers, relativePath, isDirectory);
}

function assertNotRoot(relativePath: string, message: string): void {
  if (!relativePath) throw new RunnerError(400, 'INVALID_PATH', message);
}

async function listDirectoryRecursive(
  matchers: IgnoreMatchers,
  absoluteDirectory: string,
  relativeBase: string,
  depth: number,
  mode: FileMode,
  showIgnored: boolean,
  budget: DirectoryBudget,
): Promise<FileNode[]> {
  const names = await fs.readdir(absoluteDirectory);
  names.sort((left, right) => left.localeCompare(right));
  const entries: FileNode[] = [];

  for (const name of names) {
    if (budget.entries >= LIMITS.treeEntries) {
      budget.truncated = true;
      break;
    }
    const absolutePath = path.join(absoluteDirectory, name);
    const relativePath = relativeBase ? `${relativeBase}/${name}` : name;
    let stat;
    try {
      stat = await fs.lstat(absolutePath);
    } catch (error) {
      if (isNodeError(error, 'ENOENT')) continue;
      throw error;
    }
    const type = nodeTypeFromStat(stat);
    const isDirectory = type === 'directory';
    if (shouldSkipEntry(matchers, relativePath, isDirectory, mode, showIgnored)) continue;
    budget.entries += 1;
    const node: FileNode = {
      name,
      path: relativePath,
      type,
      ...(type !== 'directory' ? { size: stat.size } : {}),
      modifiedAt: Math.round(stat.mtimeMs),
    };
    if (isDirectory && depth > 1) {
      node.children = await listDirectoryRecursive(
        matchers,
        absolutePath,
        relativePath,
        depth - 1,
        mode,
        showIgnored,
        budget,
      );
      if (budget.truncated) node.truncated = true;
    }
    entries.push(node);
    if (budget.truncated) break;
  }

  entries.sort((left, right) => {
    if (left.type === 'directory' && right.type !== 'directory') return -1;
    if (right.type === 'directory' && left.type !== 'directory') return 1;
    return left.name.localeCompare(right.name);
  });
  return entries;
}

export async function listDirectory(
  workspaceRoot: string,
  projectId: string,
  input: { path?: string; depth?: number; mode: FileMode; showIgnored?: boolean },
): Promise<ListDirectoryResult> {
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  const depth = Math.max(1, Math.min(MAX_DIRECTORY_DEPTH, input.depth ?? 2));
  const matchers = await loadIgnoreMatchers(projectRoot);
  const relative = normalizeWorkspacePath(input.path ?? '', true);
  const resolved = await resolveWorkspacePath(projectRoot, relative, {
    followFinalSymlink: true,
    mustExist: true,
    allowRoot: true,
  });
  const stat = await fs.stat(resolved.absolutePath);
  if (!stat.isDirectory()) throw new RunnerError(400, 'NOT_A_DIRECTORY', 'The path is not a directory');
  if (input.mode === 'ai' && relative && isAiIgnored(matchers, relative, true)) {
    throw new RunnerError(403, 'FILE_IGNORED', 'This directory is excluded from AI context');
  }
  const budget: DirectoryBudget = { entries: 0, truncated: false };
  const entries = await listDirectoryRecursive(
    matchers,
    resolved.absolutePath,
    relative,
    depth,
    input.mode,
    input.showIgnored ?? false,
    budget,
  );
  return { path: relative, entries, truncated: budget.truncated };
}

async function readFileFromRoot(
  projectRoot: string,
  matchers: IgnoreMatchers,
  input: {
    path: string;
    mode: FileMode;
    startLine?: number;
    lineCount?: number;
  },
): Promise<ReadFileResult> {
  const relative = normalizeWorkspacePath(input.path, false);
  assertNotRoot(relative, 'A file path is required');
  const resolved = await resolveWorkspacePath(projectRoot, relative, {
    followFinalSymlink: true,
    mustExist: true,
    allowRoot: false,
  });
  const actualRelative = workspaceRelative(resolved.realRoot, resolved.absolutePath);
  if (input.mode === 'ai') {
    if (
      isAiIgnored(matchers, relative, false) ||
      (actualRelative && isAiIgnored(matchers, actualRelative, false))
    ) {
      throw new RunnerError(403, 'FILE_IGNORED', 'This file is excluded from AI context');
    }
  }
  const stat = await fs.stat(resolved.absolutePath);
  if (!stat.isFile()) throw new RunnerError(400, 'NOT_A_FILE', 'The path is not a regular file');
  const maxBytes = input.mode === 'ai' ? LIMITS.fileReadBytes : LIMITS.projectFileMaxBytes;
  if (stat.size > maxBytes) {
    throw new RunnerError(
      413,
      'FILE_TOO_LARGE',
      `The file is ${stat.size} bytes; the read limit is ${maxBytes} bytes.`,
    );
  }
  const buffer = await fs.readFile(resolved.absolutePath);
  const text = decodeUtf8OrNull(buffer);
  if (text === null) {
    return {
      path: relative,
      content: '',
      binary: true,
      size: stat.size,
      mode: stat.mode & 0o777,
      modifiedAt: Math.round(stat.mtimeMs),
      totalLines: 0,
      startLine: 1,
      endLine: 0,
      truncated: false,
    };
  }

  const lines = text.split('\n');
  const totalLines = lineCount(text);
  if (input.mode === 'ai') {
    const startLine = Math.max(1, input.startLine ?? 1);
    const count = Math.max(1, Math.min(MAX_READ_LINES, input.lineCount ?? MAX_READ_LINES));
    const endLine = Math.min(totalLines, startLine + count - 1);
    const selected = lines.slice(startLine - 1, endLine).join('\n');
    const content = selected.slice(0, LIMITS.fileReadBytes);
    return {
      path: relative,
      content,
      binary: false,
      size: stat.size,
      mode: stat.mode & 0o777,
      modifiedAt: Math.round(stat.mtimeMs),
      totalLines,
      startLine,
      endLine,
      truncated: content.length < selected.length || endLine < totalLines,
    };
  }

  return {
    path: relative,
    content: text,
    binary: false,
    size: stat.size,
    mode: stat.mode & 0o777,
    modifiedAt: Math.round(stat.mtimeMs),
    totalLines,
    startLine: 1,
    endLine: totalLines,
    truncated: false,
  };
}

export async function readFile(
  workspaceRoot: string,
  projectId: string,
  input: { path: string; mode: FileMode; startLine?: number; lineCount?: number },
): Promise<ReadFileResult> {
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  const matchers = await loadIgnoreMatchers(projectRoot);
  return readFileFromRoot(projectRoot, matchers, input);
}

export async function readRawFile(
  workspaceRoot: string,
  projectId: string,
  input: { path: string },
): Promise<{ path: string; data: Buffer; size: number; modifiedAt: number; mode: number }> {
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  const relative = normalizeWorkspacePath(input.path, false);
  const resolved = await resolveWorkspacePath(projectRoot, relative, {
    followFinalSymlink: true,
    mustExist: true,
    allowRoot: false,
  });
  const stat = await fs.stat(resolved.absolutePath);
  if (!stat.isFile()) throw new RunnerError(400, 'NOT_A_FILE', 'The path is not a regular file');
  if (stat.size > LIMITS.maxUploadBytes) {
    throw new RunnerError(413, 'FILE_TOO_LARGE', 'The file is too large to download.');
  }
  const data = await fs.readFile(resolved.absolutePath);
  return {
    path: relative,
    data,
    size: stat.size,
    modifiedAt: Math.round(stat.mtimeMs),
    mode: stat.mode & 0o777,
  };
}

export async function readMultipleFiles(
  workspaceRoot: string,
  projectId: string,
  input: { paths: string[]; mode: FileMode },
): Promise<
  Array<
    | { path: string; ok: true; file: ReadFileResult }
    | { path: string; ok: false; error: string; code: string }
  >
> {
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  const matchers = await loadIgnoreMatchers(projectRoot);
  const results = [];
  for (const rawPath of input.paths.slice(0, 20)) {
    try {
      const file = await readFileFromRoot(projectRoot, matchers, {
        path: rawPath,
        mode: input.mode,
      });
      results.push({ path: rawPath, ok: true as const, file });
    } catch (error) {
      const runnerError = error as RunnerError;
      results.push({
        path: rawPath,
        ok: false as const,
        code: runnerError.code ?? 'READ_FAILED',
        error: error instanceof Error ? error.message : 'Could not read the file',
      });
    }
  }
  return results;
}

export async function getFileInfo(
  workspaceRoot: string,
  projectId: string,
  input: { path: string; mode: FileMode },
): Promise<FileInfoResult> {
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  const matchers = await loadIgnoreMatchers(projectRoot);
  const relative = normalizeWorkspacePath(input.path, true);
  const resolved = await resolveWorkspacePath(projectRoot, relative, {
    followFinalSymlink: false,
    mustExist: false,
    allowRoot: true,
  });
  if (input.mode === 'ai' && relative) {
    if (isAiIgnored(matchers, relative, false) || isAiIgnored(matchers, relative, true)) {
      // A directory may be intentionally checked as a directory.
      try {
        const lstat = await fs.lstat(resolved.absolutePath);
        if (!lstat.isDirectory() && isAiIgnored(matchers, relative, false)) {
          throw new RunnerError(403, 'FILE_IGNORED', 'This path is excluded from AI context');
        }
        if (lstat.isDirectory() && isAiIgnored(matchers, relative, true)) {
          throw new RunnerError(403, 'FILE_IGNORED', 'This path is excluded from AI context');
        }
      } catch (error) {
        if (isNodeError(error, 'ENOENT')) throw new RunnerError(404, 'NOT_FOUND', 'Path was not found');
        throw error;
      }
    }
  }
  try {
    const stat = await fs.lstat(resolved.absolutePath);
    const type = nodeTypeFromStat(stat);
    const info: FileInfoResult = {
      path: relative,
      type: type === 'symlink' ? 'symlink' : type,
      exists: true,
      size: stat.size,
      modifiedAt: Math.round(stat.mtimeMs),
      mode: stat.mode & 0o777,
    };
    if (stat.isSymbolicLink()) {
      info.linkTarget = await fs.readlink(resolved.absolutePath);
    }
    return info;
  } catch (error) {
    if (isNodeError(error, 'ENOENT')) {
      return { path: relative, type: 'file', exists: false };
    }
    throw error;
  }
}

export function validatePathBoundary(projectRoot: string, absolutePath: string): void {
  if (!isPathInside(projectRoot, absolutePath)) {
    throw new RunnerError(400, 'PATH_ESCAPE', 'The path escapes the project workspace');
  }
}
