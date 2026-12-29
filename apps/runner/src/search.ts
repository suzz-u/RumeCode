import fs from 'node:fs/promises';
import path from 'node:path';
import { LIMITS } from '@rumecode/shared';
import {
  normalizeWorkspacePath,
  resolveWorkspacePath,
  workspaceRelative,
} from '@rumecode/security';
import { recordUserEdits } from './checkpoints';
import { RunnerError, isNodeError } from './errors';
import { writeBufferAtomic } from './file-write';
import {
  isAiIgnored,
  isDefaultIgnored,
  loadIgnoreMatchers,
  type IgnoreMatchers,
} from './ignore';
import { withProjectLock } from './lock';
import { ensureProjectDirectory, validateProjectId } from './workspace';
import type {
  FileMode,
  FileNodeType,
  SearchContentMatch,
  SearchFileMatch,
  SearchReplaceFailure,
  SearchReplacePreview,
  SearchReplacePreviewFile,
  SearchReplacePreviewLine,
  SearchReplaceResult,
} from './file-types';

const MAX_REPLACE_PREVIEW_FILES = 40;
const MAX_REPLACE_PREVIEW_LINES_PER_FILE = 10;
const MAX_REPLACE_PREVIEW_LINES = 120;
const MAX_REPLACE_PREVIEW_LINE_CHARS = 300;

interface SearchBudget {
  scanned: number;
  truncated: boolean;
}

function skipForSearch(
  matchers: IgnoreMatchers,
  relativePath: string,
  isDirectory: boolean,
  mode: FileMode,
): boolean {
  if (mode === 'ai') return isAiIgnored(matchers, relativePath, isDirectory);
  return isDefaultIgnored(matchers, relativePath, isDirectory);
}

function globToRegExp(glob: string): RegExp {
  let output = '^';
  for (let index = 0; index < glob.length; index += 1) {
    const char = glob[index]!;
    if (char === '*') {
      if (glob[index + 1] === '*') {
        output += '.*';
        index += 1;
      } else {
        output += '[^/]*';
      }
    } else if (char === '?') {
      output += '[^/]';
    } else {
      output += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  output += '$';
  return new RegExp(output, 'i');
}

function nameMatcher(pattern: string): (relativePath: string) => boolean {
  if (!/[*?]/.test(pattern)) {
    const needle = pattern.toLowerCase();
    return (relativePath) => relativePath.toLowerCase().includes(needle);
  }
  const matcher = globToRegExp(pattern);
  return (relativePath) => matcher.test(path.posix.basename(relativePath));
}

function nodeTypeFromStat(stat: { isDirectory(): boolean; isSymbolicLink(): boolean }): FileNodeType {
  if (stat.isSymbolicLink()) return 'symlink';
  if (stat.isDirectory()) return 'directory';
  return 'file';
}

async function walkProject(
  matchers: IgnoreMatchers,
  absoluteDirectory: string,
  relativeBase: string,
  mode: FileMode,
  budget: SearchBudget,
  visit: (absolutePath: string, relativePath: string, type: FileNodeType) => Promise<boolean>,
  depth = 0,
): Promise<void> {
  if (depth > 30 || budget.truncated) return;
  let names: string[];
  try {
    names = await fs.readdir(absoluteDirectory);
  } catch (error) {
    if (isNodeError(error, 'ENOENT') || isNodeError(error, 'EACCES')) return;
    throw error;
  }
  names.sort((left, right) => left.localeCompare(right));
  for (const name of names) {
    if (budget.truncated) break;
    const absolutePath = path.join(absoluteDirectory, name);
    const relativePath = relativeBase ? `${relativeBase}/${name}` : name;
    let stat;
    try {
      stat = await fs.lstat(absolutePath);
    } catch {
      continue;
    }
    const type = nodeTypeFromStat(stat);
    const isDirectory = type === 'directory';
    if (skipForSearch(matchers, relativePath, isDirectory, mode)) continue;
    budget.scanned += 1;
    if (budget.scanned > 50_000) {
      budget.truncated = true;
      break;
    }
    const keepGoing = await visit(absolutePath, relativePath, type);
    if (!keepGoing) budget.truncated = true;
    if (isDirectory) {
      await walkProject(
        matchers,
        absolutePath,
        relativePath,
        mode,
        budget,
        visit,
        depth + 1,
      );
    }
  }
}

async function resolveStartDirectory(
  projectRoot: string,
  inputPath: string | undefined,
  mode: FileMode,
): Promise<{ absolutePath: string; relativePath: string }> {
  const relative = normalizeWorkspacePath(inputPath ?? '', true);
  const resolved = await resolveWorkspacePath(projectRoot, relative, {
    followFinalSymlink: true,
    mustExist: true,
    allowRoot: true,
  });
  const stat = await fs.stat(resolved.absolutePath);
  if (!stat.isDirectory()) {
    throw new RunnerError(400, 'NOT_A_DIRECTORY', 'The search path is not a directory');
  }
  if (mode === 'ai' && relative) {
    const matchers = await loadIgnoreMatchers(projectRoot);
    if (isAiIgnored(matchers, relative, true)) {
      throw new RunnerError(403, 'FILE_IGNORED', 'This directory is excluded from AI context');
    }
  }
  return { absolutePath: resolved.absolutePath, relativePath: relative };
}

export async function searchFiles(
  workspaceRoot: string,
  projectId: string,
  input: {
    pattern: string;
    path?: string;
    mode: FileMode;
    maxResults?: number;
  },
): Promise<{ matches: SearchFileMatch[]; truncated: boolean }> {
  if (!input.pattern.trim()) throw new RunnerError(400, 'INVALID_SEARCH', 'A pattern is required');
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  const matchers = await loadIgnoreMatchers(projectRoot);
  const start = await resolveStartDirectory(projectRoot, input.path, input.mode);
  const limit = Math.max(1, Math.min(100, input.maxResults ?? 50));
  const matchesPattern = nameMatcher(input.pattern);
  const matches: SearchFileMatch[] = [];
  const budget: SearchBudget = { scanned: 0, truncated: false };

  await walkProject(
    matchers,
    start.absolutePath,
    start.relativePath,
    input.mode,
    budget,
    async (absolutePath, relativePath, type) => {
      const candidate = start.relativePath
        ? relativePath.slice(start.relativePath.length + 1)
        : relativePath;
      if (!matchesPattern(candidate) && !matchesPattern(relativePath)) return true;
      let size: number | undefined;
      let modifiedAt: number | undefined;
      try {
        const stat = await fs.lstat(absolutePath);
        size = stat.size;
        modifiedAt = Math.round(stat.mtimeMs);
      } catch {
        return true;
      }
      matches.push({ path: relativePath, type, size, modifiedAt });
      if (matches.length >= limit) return false;
      return true;
    },
  );

  return { matches, truncated: budget.truncated };
}

function compileContentPattern(pattern: string, regex: boolean, caseSensitive: boolean): RegExp {
  if (regex) {
    if (pattern.length > 500) {
      throw new RunnerError(400, 'INVALID_REGEX', 'Regular expressions are limited to 500 characters');
    }
    try {
      return new RegExp(pattern, caseSensitive ? '' : 'i');
    } catch {
      throw new RunnerError(400, 'INVALID_REGEX', 'The search pattern is not a valid regular expression');
    }
  }
  return new RegExp(
    pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    caseSensitive ? '' : 'i',
  );
}

export async function searchContent(
  workspaceRoot: string,
  projectId: string,
  input: {
    pattern: string;
    path?: string;
    regex?: boolean;
    caseSensitive?: boolean;
    mode: FileMode;
    maxResults?: number;
  },
): Promise<{ matches: SearchContentMatch[]; truncated: boolean }> {
  if (!input.pattern) throw new RunnerError(400, 'INVALID_SEARCH', 'A pattern is required');
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  const matchers = await loadIgnoreMatchers(projectRoot);
  const start = await resolveStartDirectory(projectRoot, input.path, input.mode);
  const limit = Math.max(1, Math.min(100, input.maxResults ?? 50));
  const expression = compileContentPattern(
    input.pattern,
    input.regex ?? false,
    input.caseSensitive ?? false,
  );
  const matches: SearchContentMatch[] = [];
  const budget: SearchBudget = { scanned: 0, truncated: false };
  const rootReal = await fs.realpath(projectRoot);

  await walkProject(
    matchers,
    start.absolutePath,
    start.relativePath,
    input.mode,
    budget,
    async (absolutePath, relativePath, type) => {
      if (type !== 'file') return true;
      // Skip symlinks by construction (type would be symlink), and verify containment.
      const relativeToRoot = path.relative(rootReal, absolutePath);
      if (relativeToRoot.startsWith('..') || path.isAbsolute(relativeToRoot)) return true;
      let stat;
      try {
        stat = await fs.lstat(absolutePath);
      } catch {
        return true;
      }
      if (!stat.isFile() || stat.size > LIMITS.searchFileBytes) return true;
      let text: string;
      try {
        const buffer = await fs.readFile(absolutePath);
        if (buffer.includes(0)) return true;
        text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
      } catch {
        return true;
      }
      const lines = text.split('\n');
      for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index]!;
        if (!expression.test(line)) continue;
        matches.push({
          path: relativePath,
          line: index + 1,
          text: line.length > 500 ? `${line.slice(0, 500)}…` : line,
        });
        if (matches.length >= limit) return false;
      }
      return true;
    },
  );

  return { matches, truncated: budget.truncated };
}

export async function findFilesForContext(
  workspaceRoot: string,
  projectId: string,
  query: string,
): Promise<string[]> {
  const result = await searchFiles(workspaceRoot, projectId, {
    pattern: query,
    mode: 'ai',
    maxResults: 20,
  });
  return result.matches.map((match) => match.path);
}

interface ReplaceInput {
  pattern: string;
  replacement: string;
  path?: string;
  regex?: boolean;
  caseSensitive?: boolean;
  mode: FileMode;
}

interface ReplaceContext {
  projectId: string;
  matchers: IgnoreMatchers;
  start: { absolutePath: string; relativePath: string };
  expression: RegExp;
  rootReal: string;
  budget: SearchBudget;
}

function assertReplaceInput(input: ReplaceInput): void {
  if (!input.pattern) throw new RunnerError(400, 'INVALID_SEARCH', 'A pattern is required');
  if (input.pattern.length > 500) {
    throw new RunnerError(400, 'INVALID_SEARCH', 'The search pattern is too long');
  }
  if (input.pattern.includes('\0')) {
    throw new RunnerError(400, 'INVALID_SEARCH', 'The search pattern cannot contain null bytes');
  }
  if (input.replacement.length > 5000) {
    throw new RunnerError(400, 'INVALID_REPLACE', 'The replacement is too long');
  }
  if (input.replacement.includes('\0')) {
    throw new RunnerError(400, 'INVALID_REPLACE', 'The replacement cannot contain null bytes');
  }
}

async function withReplaceContext<T>(
  workspaceRoot: string,
  projectId: string,
  input: ReplaceInput,
  task: (context: ReplaceContext) => Promise<T>,
): Promise<T> {
  assertReplaceInput(input);
  const validProjectId = validateProjectId(projectId);
  return withProjectLock(validProjectId, async () => {
    const projectRoot = await ensureProjectDirectory(workspaceRoot, validProjectId);
    const matchers = await loadIgnoreMatchers(projectRoot);
    const start = await resolveStartDirectory(projectRoot, input.path, input.mode);
    const base = compileContentPattern(
      input.pattern,
      input.regex ?? false,
      input.caseSensitive ?? false,
    );
    const expression = new RegExp(base.source, input.caseSensitive ? 'g' : 'gi');
    const rootReal = await fs.realpath(projectRoot);
    return task({
      projectId: validProjectId,
      matchers,
      start,
      expression,
      rootReal,
      budget: { scanned: 0, truncated: false },
    });
  });
}

function containedRelativePath(rootReal: string, absolutePath: string): string | null {
  try {
    const relativePath = workspaceRelative(rootReal, absolutePath);
    return relativePath || null;
  } catch {
    return null;
  }
}

async function readReplaceableText(
  absolutePath: string,
): Promise<{ text: string; mode: number } | null> {
  let stat;
  try {
    stat = await fs.lstat(absolutePath);
  } catch {
    return null;
  }
  if (!stat.isFile() || stat.size > LIMITS.searchFileBytes) return null;
  try {
    const buffer = await fs.readFile(absolutePath);
    if (buffer.includes(0)) return null;
    return {
      text: new TextDecoder('utf-8', { fatal: true }).decode(buffer),
      mode: stat.mode & 0o777,
    };
  } catch {
    return null;
  }
}

function replaceLine(
  line: string,
  expression: RegExp,
  replacement: string,
  regex: boolean,
): { text: string; matches: number } {
  const countExpression = new RegExp(expression.source, expression.flags);
  let matches = 0;
  let match: RegExpExecArray | null;
  while ((match = countExpression.exec(line)) !== null) {
    matches += 1;
    if (match[0].length === 0) countExpression.lastIndex += 1;
  }
  if (matches === 0) return { text: line, matches: 0 };
  const replaceExpression = new RegExp(expression.source, expression.flags);
  const text = regex
    ? line.replace(replaceExpression, replacement)
    : line.replace(replaceExpression, () => replacement);
  return { text, matches };
}

function truncatePreviewLine(value: string): string {
  return value.length > MAX_REPLACE_PREVIEW_LINE_CHARS
    ? `${value.slice(0, MAX_REPLACE_PREVIEW_LINE_CHARS)}…`
    : value;
}

function replaceText(
  text: string,
  expression: RegExp,
  replacement: string,
  regex: boolean,
): { content: string; changed: boolean; matchCount: number; lines: SearchReplacePreviewLine[] } {
  const lines = text.split('\n');
  const previewLines: SearchReplacePreviewLine[] = [];
  let matchCount = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index]!;
    const hasCarriageReturn = rawLine.endsWith('\r');
    const body = hasCarriageReturn ? rawLine.slice(0, -1) : rawLine;
    const replaced = replaceLine(body, expression, replacement, regex);
    if (replaced.matches === 0 || replaced.text === body) continue;
    lines[index] = hasCarriageReturn ? `${replaced.text}\r` : replaced.text;
    matchCount += replaced.matches;
    previewLines.push({
      line: index + 1,
      before: truncatePreviewLine(body),
      after: truncatePreviewLine(replaced.text),
    });
  }
  if (matchCount === 0) {
    return { content: text, changed: false, matchCount: 0, lines: [] };
  }
  return { content: lines.join('\n'), changed: true, matchCount, lines: previewLines };
}

export async function previewReplaceContent(
  workspaceRoot: string,
  projectId: string,
  input: ReplaceInput,
): Promise<SearchReplacePreview> {
  return withReplaceContext(workspaceRoot, projectId, input, async (context) => {
    const files: SearchReplacePreviewFile[] = [];
    let fileCount = 0;
    let matchCount = 0;
    let previewLineCount = 0;
    let truncated = false;

    await walkProject(
      context.matchers,
      context.start.absolutePath,
      context.start.relativePath,
      input.mode,
      context.budget,
      async (absolutePath, relativePath, type) => {
        if (type !== 'file') return true;
        if (!containedRelativePath(context.rootReal, absolutePath)) return true;
        const file = await readReplaceableText(absolutePath);
        if (!file) return true;
        const replaced = replaceText(
          file.text,
          context.expression,
          input.replacement,
          input.regex ?? false,
        );
        if (!replaced.changed) return true;
        fileCount += 1;
        matchCount += replaced.matchCount;
        if (files.length >= MAX_REPLACE_PREVIEW_FILES) {
          truncated = true;
          return true;
        }
        const remainingLines = Math.max(
          0,
          MAX_REPLACE_PREVIEW_LINES - previewLineCount,
        );
        const lineLimit = Math.min(MAX_REPLACE_PREVIEW_LINES_PER_FILE, remainingLines);
        const previewLines = replaced.lines.slice(0, lineLimit);
        if (previewLines.length < replaced.lines.length) truncated = true;
        previewLineCount += previewLines.length;
        files.push({
          path: relativePath,
          matchCount: replaced.matchCount,
          lines: previewLines,
        });
        return true;
      },
    );

    if (context.budget.truncated) truncated = true;
    return { files, matchCount, fileCount, truncated };
  });
}

export async function replaceContent(
  workspaceRoot: string,
  projectId: string,
  input: ReplaceInput,
): Promise<SearchReplaceResult> {
  return withReplaceContext(workspaceRoot, projectId, input, async (context) => {
    const replacedPaths: string[] = [];
    const failures: SearchReplaceFailure[] = [];
    const editedPaths = new Set<string>();
    let replacements = 0;

    await walkProject(
      context.matchers,
      context.start.absolutePath,
      context.start.relativePath,
      input.mode,
      context.budget,
      async (absolutePath, relativePath, type) => {
        if (type !== 'file') return true;
        const actualRelative = containedRelativePath(context.rootReal, absolutePath);
        if (!actualRelative) return true;
        const file = await readReplaceableText(absolutePath);
        if (!file) return true;
        const replaced = replaceText(
          file.text,
          context.expression,
          input.replacement,
          input.regex ?? false,
        );
        if (!replaced.changed) return true;
        const updated = Buffer.from(replaced.content, 'utf8');
        if (updated.byteLength > LIMITS.fileWriteBytes) {
          failures.push({
            path: relativePath,
            code: 'FILE_TOO_LARGE',
            message: `The replaced file exceeds the ${LIMITS.fileWriteBytes}-byte write limit.`,
          });
          return true;
        }
        try {
          await writeBufferAtomic(absolutePath, updated, file.mode);
          replacedPaths.push(relativePath);
          editedPaths.add(actualRelative);
          replacements += replaced.matchCount;
        } catch (error) {
          failures.push({
            path: relativePath,
            code: error instanceof RunnerError ? error.code : 'WRITE_FAILED',
            message:
              error instanceof RunnerError
                ? error.message
                : 'Could not write this file.',
          });
        }
        return true;
      },
    );

    if (editedPaths.size > 0) {
      await recordUserEdits(workspaceRoot, context.projectId, [...editedPaths]);
    }
    return {
      replacedFiles: replacedPaths.length,
      replacements,
      replacedPaths,
      failures,
      truncated: context.budget.truncated,
    };
  });
}
