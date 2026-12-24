import fs from 'node:fs/promises';
import path from 'node:path';
import ignore from 'ignore';
import { DEFAULT_IGNORE_PATTERNS, SECRET_IGNORE_PATTERNS } from '@rumecode/shared';
import {
  isPathInside,
  normalizeWorkspacePath,
  resolveWorkspacePath,
} from '@rumecode/security';

type IgnoreMatcher = ReturnType<typeof ignore>;

const MAX_IGNORE_FILE_BYTES = 256 * 1024;

async function readIgnoreFile(projectRoot: string, relativePath: string): Promise<string[]> {
  try {
    const resolved = await resolveWorkspacePath(projectRoot, relativePath, {
      followFinalSymlink: true,
      mustExist: false,
    });
    if (!isPathInside(resolved.realRoot, resolved.absolutePath)) return [];
    const stat = await fs.stat(resolved.absolutePath);
    if (!stat.isFile() || stat.size > MAX_IGNORE_FILE_BYTES) return [];
    const content = await fs.readFile(resolved.absolutePath, 'utf8');
    return content.split(/\r?\n/);
  } catch {
    return [];
  }
}

export interface IgnoreMatchers {
  defaults: IgnoreMatcher;
  secrets: IgnoreMatcher;
  project: IgnoreMatcher;
  hasProjectRules: boolean;
}

export async function loadIgnoreMatchers(projectRoot: string): Promise<IgnoreMatchers> {
  const defaults = ignore().add([...DEFAULT_IGNORE_PATTERNS]);
  const secrets = ignore().add([...SECRET_IGNORE_PATTERNS]);
  const projectPatterns: string[] = [];
  for (const file of ['.gitignore', '.rumecodeignore', '.rumecode/ignore']) {
    projectPatterns.push(...(await readIgnoreFile(projectRoot, file)));
  }
  const project = ignore().add(projectPatterns);
  return {
    defaults,
    secrets,
    project,
    hasProjectRules: projectPatterns.length > 0,
  };
}

function candidatePaths(relativePath: string, isDirectory: boolean): string[] {
  const normalized = normalizeWorkspacePath(relativePath, true);
  if (!normalized) return [];
  return isDirectory ? [normalized, `${normalized}/`] : [normalized];
}

function matches(matcher: IgnoreMatcher, relativePath: string, isDirectory: boolean): boolean {
  for (const candidate of candidatePaths(relativePath, isDirectory)) {
    try {
      if (matcher.ignores(candidate)) return true;
    } catch {
      // Ignore malformed patterns on a per-path basis.
    }
  }
  return false;
}

export function isDefaultIgnored(
  matchers: IgnoreMatchers,
  relativePath: string,
  isDirectory: boolean,
): boolean {
  return matches(matchers.defaults, relativePath, isDirectory);
}

export function isSecretPath(matchers: IgnoreMatchers, relativePath: string): boolean {
  const normalized = relativePath ? normalizeWorkspacePath(relativePath, true) : '';
  if (!normalized) return false;
  return matches(matchers.secrets, normalized, false) || matches(matchers.secrets, normalized, true);
}

export function isProjectIgnored(
  matchers: IgnoreMatchers,
  relativePath: string,
  isDirectory: boolean,
): boolean {
  if (!matchers.hasProjectRules) return false;
  return matches(matchers.project, relativePath, isDirectory);
}

export function isAiIgnored(
  matchers: IgnoreMatchers,
  relativePath: string,
  isDirectory: boolean,
): boolean {
  if (!relativePath) return false;
  return (
    isDefaultIgnored(matchers, relativePath, isDirectory) ||
    isProjectIgnored(matchers, relativePath, isDirectory) ||
    isSecretPath(matchers, relativePath)
  );
}

export function isSearchIgnored(
  matchers: IgnoreMatchers,
  relativePath: string,
  isDirectory: boolean,
  mode: 'ai' | 'user',
): boolean {
  if (!relativePath) return false;
  if (mode === 'ai') return isAiIgnored(matchers, relativePath, isDirectory);
  return isDefaultIgnored(matchers, relativePath, isDirectory);
}

export function isSecretOrProjectIgnoredPath(
  matchers: IgnoreMatchers,
  relativePath: string,
): boolean {
  return isSecretPath(matchers, relativePath) || isProjectIgnored(matchers, relativePath, false);
}

export function displayPath(relativePath: string): string {
  return relativePath.split(path.sep).join('/');
}
