import fs from 'node:fs/promises';
import path from 'node:path';

export class PathEscapeError extends Error {
  readonly code = 'PATH_ESCAPE';

  constructor(message = 'The path escapes the project workspace') {
    super(message);
    this.name = 'PathEscapeError';
  }
}

export function assertNoNullBytes(value: string): void {
  if (value.includes('\u0000')) throw new PathEscapeError('Paths may not contain null bytes');
}

/**
 * Returns a normalized POSIX-style path relative to a workspace root.
 * Empty input (or ".") represents the root itself.
 */
export function normalizeWorkspacePath(input: string, allowRoot = true): string {
  if (typeof input !== 'string') throw new PathEscapeError('Path must be a string');
  assertNoNullBytes(input);
  if (input.length > 1000) throw new PathEscapeError('Path is too long');
  if (input.startsWith('/') || /^[A-Za-z]:[\\/]/.test(input)) {
    throw new PathEscapeError('Absolute paths are not allowed');
  }
  const normalized = path.posix.normalize(input.replaceAll('\\', '/')).replace(/^\.\//, '');
  if (normalized === '..' || normalized.startsWith('../')) {
    throw new PathEscapeError('The path escapes the workspace');
  }
  if (normalized === '.' || normalized === '') {
    if (!allowRoot) throw new PathEscapeError('The workspace root is not allowed here');
    return '';
  }
  if (normalized.startsWith('/')) throw new PathEscapeError('Absolute paths are not allowed');
  return normalized;
}

export function isPathInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/**
 * Resolves a workspace-relative path while following symlinks only when the
 * final real path stays inside the workspace root. For writes, the nearest
 * existing ancestor is resolved so an intermediate symlink cannot escape.
 */
export async function resolveWorkspacePath(
  root: string,
  relativePath: string,
  options: { followFinalSymlink?: boolean; mustExist?: boolean; allowRoot?: boolean } = {},
): Promise<{ relativePath: string; absolutePath: string; realRoot: string }> {
  const followFinalSymlink = options.followFinalSymlink ?? true;
  const mustExist = options.mustExist ?? false;
  const allowRoot = options.allowRoot ?? true;
  const normalized = normalizeWorkspacePath(relativePath, allowRoot);

  const realRoot = await fs.realpath(root);
  const rootStat = await fs.stat(realRoot);
  if (!rootStat.isDirectory()) throw new Error('Workspace root is not a directory');

  const lexical = path.resolve(realRoot, normalized);
  if (!isPathInside(realRoot, lexical)) throw new PathEscapeError();

  let existing = lexical;
  const suffixParts: string[] = [];
  let exists = false;

  while (true) {
    try {
      await fs.lstat(existing);
      exists = true;
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      if (existing === realRoot) break;
      suffixParts.unshift(path.basename(existing));
      const parent = path.dirname(existing);
      if (parent === existing) break;
      existing = parent;
    }
  }

  if (!exists) {
    if (mustExist) throw new PathEscapeError('The requested path does not exist');
    const realAncestor = await fs.realpath(existing);
    if (!isPathInside(realRoot, realAncestor)) throw new PathEscapeError();
    const absolutePath = path.resolve(realAncestor, ...suffixParts);
    if (!isPathInside(realRoot, absolutePath)) throw new PathEscapeError();
    return { relativePath: normalized, absolutePath, realRoot };
  }

  const stat = await fs.lstat(existing);
  if (stat.isSymbolicLink() && !followFinalSymlink && existing === lexical) {
    const parentReal = await fs.realpath(path.dirname(existing));
    if (!isPathInside(realRoot, parentReal)) throw new PathEscapeError();
    const absolutePath = path.join(parentReal, path.basename(existing));
    if (!isPathInside(realRoot, absolutePath)) throw new PathEscapeError();
    return { relativePath: normalized, absolutePath, realRoot };
  }

  const resolved = await fs.realpath(existing);
  if (!isPathInside(realRoot, resolved)) throw new PathEscapeError();

  const absolutePath =
    suffixParts.length > 0 ? path.resolve(resolved, ...suffixParts) : resolved;
  if (!isPathInside(realRoot, absolutePath)) throw new PathEscapeError();
  return { relativePath: normalized, absolutePath, realRoot };
}

export function workspaceRelative(realRoot: string, absolutePath: string): string {
  const relative = path.relative(realRoot, absolutePath);
  if (relative === '') return '';
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new PathEscapeError();
  return relative.split(path.sep).join('/');
}

export function sanitizeFilename(name: string): string {
  const base = path.posix.basename(name.replaceAll('\\', '/')).trim();
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 200);
  if (!cleaned || cleaned === '.' || cleaned === '..') return 'untitled';
  return cleaned;
}
