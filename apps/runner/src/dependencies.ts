import fs from 'node:fs/promises';
import path from 'node:path';
import { isRecord } from '@rumecode/shared';
import { normalizeWorkspacePath, resolveWorkspacePath } from '@rumecode/security';
import { isNodeError } from './errors';
import { ensureProjectDirectory, validateProjectId } from './workspace';
import type { FileMode } from './file-types';

interface ManifestSummary {
  file: string;
  kind: string;
  summary: Record<string, unknown>;
}

interface InspectDependenciesResult {
  manifests: ManifestSummary[];
  lockfiles: Array<{ file: string; size: number }>;
  installed: Record<string, boolean>;
  notes: string[];
}

async function readSmallFile(
  projectRoot: string,
  relativePath: string,
  maxBytes = 256 * 1024,
): Promise<string | null> {
  try {
    const resolved = await resolveWorkspacePath(projectRoot, relativePath, {
      followFinalSymlink: true,
      mustExist: true,
      allowRoot: false,
    });
    const stat = await fs.stat(resolved.absolutePath);
    if (!stat.isFile() || stat.size > maxBytes) return null;
    return await fs.readFile(resolved.absolutePath, 'utf8');
  } catch {
    return null;
  }
}

async function fileExists(projectRoot: string, relativePath: string): Promise<boolean> {
  try {
    const normalized = normalizeWorkspacePath(relativePath, false);
    const resolved = await resolveWorkspacePath(projectRoot, normalized, {
      followFinalSymlink: false,
      mustExist: true,
      allowRoot: false,
    });
    await fs.lstat(resolved.absolutePath);
    return true;
  } catch {
    return false;
  }
}

function packageSummary(content: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(content);
  if (!isRecord(parsed)) return { error: 'package.json is not an object' };
  const dependencies = isRecord(parsed.dependencies) ? parsed.dependencies : {};
  const devDependencies = isRecord(parsed.devDependencies) ? parsed.devDependencies : {};
  const peerDependencies = isRecord(parsed.peerDependencies) ? parsed.peerDependencies : {};
  const optionalDependencies = isRecord(parsed.optionalDependencies)
    ? parsed.optionalDependencies
    : {};
  const scripts = isRecord(parsed.scripts) ? parsed.scripts : {};
  return {
    name: typeof parsed.name === 'string' ? parsed.name : null,
    version: typeof parsed.version === 'string' ? parsed.version : null,
    packageManager: typeof parsed.packageManager === 'string' ? parsed.packageManager : null,
    scripts: Object.fromEntries(
      Object.entries(scripts)
        .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
        .slice(0, 100),
    ),
    dependencies: Object.fromEntries(
      Object.entries(dependencies)
        .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
        .slice(0, 500),
    ),
    devDependencies: Object.fromEntries(
      Object.entries(devDependencies)
        .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
        .slice(0, 500),
    ),
    peerDependencies: Object.fromEntries(
      Object.entries(peerDependencies)
        .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
        .slice(0, 200),
    ),
    optionalDependencies: Object.fromEntries(
      Object.entries(optionalDependencies)
        .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
        .slice(0, 200),
    ),
    workspaces: parsed.workspaces ?? null,
  };
}

function textLines(content: string, limit = 80): string[] {
  return content.split(/\r?\n/).filter((line) => line.trim()).slice(0, limit);
}

export async function inspectDependencies(
  workspaceRoot: string,
  projectId: string,
  _mode: FileMode,
): Promise<InspectDependenciesResult> {
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  const manifests: ManifestSummary[] = [];
  const notes: string[] = [];

  const packageJson = await readSmallFile(projectRoot, 'package.json');
  if (packageJson) {
    try {
      manifests.push({ file: 'package.json', kind: 'npm/package.json', summary: packageSummary(packageJson) });
    } catch {
      manifests.push({ file: 'package.json', kind: 'npm/package.json', summary: { error: 'Invalid JSON' } });
      notes.push('package.json could not be parsed.');
    }
  }

  for (const [file, kind] of [
    ['pyproject.toml', 'python/pyproject.toml'],
    ['requirements.txt', 'python/requirements.txt'],
    ['Pipfile', 'python/Pipfile'],
  ] as const) {
    const content = await readSmallFile(projectRoot, file);
    if (content) manifests.push({ file, kind, summary: { lines: textLines(content) } });
  }

  for (const [file, kind] of [
    ['Cargo.toml', 'rust/Cargo.toml'],
    ['go.mod', 'go/go.mod'],
    ['Gemfile', 'ruby/Gemfile'],
    ['composer.json', 'php/composer.json'],
    ['pom.xml', 'java/pom.xml'],
    ['build.gradle', 'java/build.gradle'],
  ] as const) {
    const content = await readSmallFile(projectRoot, file);
    if (content) manifests.push({ file, kind, summary: { lines: textLines(content) } });
  }

  const lockfileNames = [
    'pnpm-lock.yaml',
    'package-lock.json',
    'yarn.lock',
    'bun.lockb',
    'bun.lock',
    'Cargo.lock',
    'go.sum',
    'poetry.lock',
    'Pipfile.lock',
    'Gemfile.lock',
    'composer.lock',
    'packages.lock.json',
  ];
  const lockfiles: Array<{ file: string; size: number }> = [];
  for (const name of lockfileNames) {
    try {
      const resolved = await resolveWorkspacePath(projectRoot, name, {
        followFinalSymlink: false,
        mustExist: true,
        allowRoot: false,
      });
      const stat = await fs.lstat(resolved.absolutePath);
      if (stat.isFile()) lockfiles.push({ file: name, size: stat.size });
    } catch (error) {
      if (!isNodeError(error, 'ENOENT')) notes.push(`Could not inspect ${name}.`);
    }
  }

  const installed: Record<string, boolean> = {
    node_modules: await fileExists(projectRoot, 'node_modules'),
    '.venv': await fileExists(projectRoot, '.venv'),
    venv: await fileExists(projectRoot, 'venv'),
    target: await fileExists(projectRoot, 'target'),
    vendor: await fileExists(projectRoot, 'vendor'),
  };

  return { manifests, lockfiles, installed, notes };
}
