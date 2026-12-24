import fs from 'node:fs/promises';
import path from 'node:path';
import { isRecord } from '@rumecode/shared';
import { resolveWorkspacePath } from '@rumecode/security';
import { ensureProjectDirectory, validateProjectId } from './workspace';

export type DetectedCommandKind = 'test' | 'build' | 'lint' | 'diagnostics';

export interface DetectedCommand {
  command: string | null;
  source: string | null;
  packageManager: string | null;
  note: string | null;
}

async function readText(projectRoot: string, relativePath: string, maxBytes = 512 * 1024): Promise<string | null> {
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

async function exists(projectRoot: string, relativePath: string): Promise<boolean> {
  try {
    const resolved = await resolveWorkspacePath(projectRoot, relativePath, {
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

function packageManagerFromPackageJson(packageJson: Record<string, unknown>): string | null {
  if (typeof packageJson.packageManager === 'string') {
    const name = packageJson.packageManager.split('@')[0];
    if (name === 'pnpm' || name === 'yarn' || name === 'npm' || name === 'bun') return name;
  }
  return null;
}

async function detectNodeCommand(
  projectRoot: string,
  kind: DetectedCommandKind,
): Promise<DetectedCommand | null> {
  const content = await readText(projectRoot, 'package.json');
  if (!content) return null;
  let packageJson: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(content);
    if (!isRecord(parsed)) return null;
    packageJson = parsed;
  } catch {
    return {
      command: null,
      source: 'package.json',
      packageManager: null,
      note: 'package.json could not be parsed.',
    };
  }
  const scripts = isRecord(packageJson.scripts) ? packageJson.scripts : {};
  const candidates: Record<DetectedCommandKind, string[]> = {
    test: ['test'],
    build: ['build'],
    lint: ['lint', 'lint:check', 'eslint'],
    diagnostics: ['typecheck', 'type-check', 'check-types', 'tsc', 'check'],
  };

  let packageManager = packageManagerFromPackageJson(packageJson);
  if (!packageManager) {
    if (await exists(projectRoot, 'pnpm-lock.yaml')) packageManager = 'pnpm';
    else if (await exists(projectRoot, 'yarn.lock')) packageManager = 'yarn';
    else if ((await exists(projectRoot, 'bun.lockb')) || (await exists(projectRoot, 'bun.lock'))) packageManager = 'bun';
    else packageManager = 'npm';
  }

  for (const candidate of candidates[kind]) {
    const script = scripts[candidate];
    if (typeof script !== 'string' || !script.trim()) continue;
    if (kind === 'test' && /no test specified/i.test(script)) continue;
    if (packageManager === 'npm') {
      return {
        command: candidate === 'test' ? 'npm test' : `npm run ${candidate}`,
        source: `package.json scripts.${candidate}`,
        packageManager,
        note: null,
      };
    }
    if (packageManager === 'yarn' || packageManager === 'bun') {
      return {
        command: `yarn run ${candidate}`.replace('yarn', packageManager),
        source: `package.json scripts.${candidate}`,
        packageManager,
        note: null,
      };
    }
    return {
      command: candidate === 'test' ? 'pnpm test' : `pnpm run ${candidate}`,
      source: `package.json scripts.${candidate}`,
      packageManager,
      note: null,
    };
  }

  if (kind === 'diagnostics' && (await exists(projectRoot, 'tsconfig.json'))) {
    return {
      command: packageManager === 'npm' ? 'npx tsc --noEmit' : `${packageManager} exec tsc --noEmit`,
      source: 'tsconfig.json',
      packageManager,
      note: 'No typecheck script was found; using tsc directly.',
    };
  }

  return {
    command: null,
    source: 'package.json',
    packageManager,
    note: `No ${kind} script was found in package.json.`,
  };
}

async function detectNonNodeCommand(
  projectRoot: string,
  kind: DetectedCommandKind,
): Promise<DetectedCommand | null> {
  if (await exists(projectRoot, 'Cargo.toml')) {
    const command =
      kind === 'test'
        ? 'cargo test'
        : kind === 'build'
          ? 'cargo build'
          : kind === 'lint'
            ? 'cargo clippy --all-targets -- -D warnings'
            : 'cargo check';
    return { command, source: 'Cargo.toml', packageManager: 'cargo', note: null };
  }
  if (await exists(projectRoot, 'go.mod')) {
    const command =
      kind === 'test'
        ? 'go test ./...'
        : kind === 'build'
          ? 'go build ./...'
          : 'go vet ./...';
    return { command, source: 'go.mod', packageManager: 'go', note: null };
  }
  if (await exists(projectRoot, 'pytest.ini')) {
    return { command: 'python3 -m pytest', source: 'pytest.ini', packageManager: 'pip', note: null };
  }
  if (await exists(projectRoot, 'pyproject.toml')) {
    const content = (await readText(projectRoot, 'pyproject.toml')) ?? '';
    if (kind === 'test' && /pytest/i.test(content)) {
      return { command: 'python3 -m pytest', source: 'pyproject.toml', packageManager: 'pip', note: null };
    }
    if (kind === 'lint' && /ruff/i.test(content)) {
      return { command: 'python3 -m ruff check .', source: 'pyproject.toml', packageManager: 'pip', note: null };
    }
    if (kind === 'diagnostics' && /mypy/i.test(content)) {
      return { command: 'python3 -m mypy .', source: 'pyproject.toml', packageManager: 'pip', note: null };
    }
  }
  if (await exists(projectRoot, 'requirements.txt')) {
    if (kind === 'test') {
      const content = (await readText(projectRoot, 'requirements.txt')) ?? '';
      if (/pytest/i.test(content)) {
        return { command: 'python3 -m pytest', source: 'requirements.txt', packageManager: 'pip', note: null };
      }
    }
  }
  if (await exists(projectRoot, 'gradlew')) {
    const command = kind === 'test' ? './gradlew test' : kind === 'build' ? './gradlew build' : null;
    if (command) return { command, source: 'gradlew', packageManager: 'gradle', note: null };
  }
  if (await exists(projectRoot, 'pom.xml')) {
    const command = kind === 'test' ? 'mvn test' : kind === 'build' ? 'mvn -q package -DskipTests' : null;
    if (command) return { command, source: 'pom.xml', packageManager: 'maven', note: null };
  }
  return null;
}

export async function detectProjectCommand(
  workspaceRoot: string,
  projectId: string,
  kind: DetectedCommandKind,
): Promise<DetectedCommand> {
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  const node = await detectNodeCommand(projectRoot, kind);
  if (node?.command) return node;
  const other = await detectNonNodeCommand(projectRoot, kind);
  if (other) return other;
  if (node) return node;
  return {
    command: null,
    source: null,
    packageManager: null,
    note: 'No conventional project command could be detected. Pass a command explicitly.',
  };
}
