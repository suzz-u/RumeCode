#!/usr/bin/env node
/**
 * Builds the portable RumeCode archive.
 *
 * The portable edition contains the launcher, the updater, a manifest and the
 * application sources. Dependencies are installed on first run by start.mjs
 * (the release workflow installs them and builds the Web UI before packaging,
 * so apps/web/.next is included when present).
 */

import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(scriptDir, '..');

const ROOT_ENTRIES = [
  'package.json',
  'pnpm-workspace.yaml',
  'pnpm-lock.yaml',
  'tsconfig.base.json',
  'tsconfig.json',
  '.env.example',
  'README.md',
  'README.en.md',
  'LICENSE',
  'CHANGELOG.md',
  'ARCHITECTURE.md',
  'SECURITY.md',
  'CONTRIBUTING.md',
  'AGENTS.md',
  'ROADMAP.md',
  'PROGRESS.md',
  'apps',
  'packages',
  'docs',
  'examples',
];

const EXCLUDED_DIRS = new Set([
  'node_modules',
  'dist',
  'coverage',
  '.turbo',
  'test-results',
  'playwright-report',
  'data',
  'secrets',
  'portable-data',
  '.rumecode-dev',
  '.git',
]);

function parseArgs(argv) {
  const options = { out: 'dist/portable', archives: true };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--no-archives') {
      options.archives = false;
    } else if (arg === '--out') {
      const value = argv[index + 1];
      if (!value) throw new Error('Missing value for --out');
      options.out = value;
      index += 1;
    } else if (arg.startsWith('--out=')) {
      options.out = arg.slice('--out='.length);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return options;
}

function helpText() {
  return `RumeCode portable builder

Usage:
  node scripts/build-portable.mjs [--out <dir>] [--no-archives]

Options:
  --out <dir>      Output directory (default: dist/portable)
  --no-archives    Create only the staging folder, no tar.gz/zip archives
  -h, --help       Show this help

The staging folder is <out>/rumecode-portable. Archives, when created, are
<out>/rumecode-portable.tar.gz, <out>/rumecode-portable.zip and
<out>/SHA256SUMS.txt.
`;
}

function readRepository() {
  if (process.env.RUMECODE_UPDATE_REPOSITORY) {
    return process.env.RUMECODE_UPDATE_REPOSITORY.trim();
  }
  try {
    const constants = fsSync.readFileSync(
      path.join(root, 'packages', 'shared', 'src', 'constants.ts'),
      'utf8',
    );
    const match = /APP_REPOSITORY_URL\s*=\s*['"]([^'"]+)['"]/.exec(constants);
    if (match) {
      return match[1]
        .replace(/^https?:\/\/github\.com\//i, '')
        .replace(/\/+$/, '');
    }
  } catch {
    // Fall back to the default repository below.
  }
  return 'suzz-u/RumeCode';
}

function shouldSkipEntry(dir, name) {
  if (name === '.DS_Store') return true;
  if (name.endsWith('.log')) return true;
  if (name === '.env') return true;
  if (name.startsWith('.env.') && name !== '.env.example') return true;
  if (
    dir.endsWith(path.join('apps', 'web', '.next')) &&
    name === 'cache'
  ) {
    return true;
  }
  return false;
}

async function copyTree(source, destination, isRootCall = false) {
  const stat = await fs.lstat(source);
  if (stat.isSymbolicLink()) return;
  if (stat.isDirectory()) {
    if (!isRootCall && EXCLUDED_DIRS.has(path.basename(source))) return;
    await fs.mkdir(destination, { recursive: true });
    const entries = await fs.readdir(source);
    for (const name of entries) {
      if (shouldSkipEntry(source, name)) continue;
      await copyTree(path.join(source, name), path.join(destination, name));
    }
    return;
  }
  if (stat.isFile()) {
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.copyFile(source, destination);
    if (stat.mode & 0o111) {
      await fs.chmod(destination, stat.mode & 0o777).catch(() => undefined);
    }
  }
}

async function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = fsSync.createReadStream(filePath);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function createZip(outDir, zipPath, folderName) {
  if (process.platform === 'win32') {
    const result = spawnSync('tar', ['-a', '-c', '-f', zipPath, folderName], {
      cwd: outDir,
      stdio: 'inherit',
    });
    return !result.error && result.status === 0;
  }
  const probe = spawnSync('zip', ['--version'], { stdio: 'ignore' });
  if (probe.error || probe.status !== 0) return false;
  const result = spawnSync('zip', ['-rq', zipPath, folderName], {
    cwd: outDir,
    stdio: 'inherit',
  });
  return !result.error && result.status === 0;
}

async function formatSize(filePath) {
  try {
    const stat = await fs.stat(filePath);
    return `${(stat.size / (1024 * 1024)).toFixed(2)} MiB`;
  } catch {
    return 'unknown size';
  }
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
    return;
  }
  if (options.help) {
    console.log(helpText());
    return;
  }

  const pkg = JSON.parse(fsSync.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const version = typeof pkg.version === 'string' ? pkg.version : '';
  if (!version) throw new Error('package.json does not contain a version.');
  const repository = readRepository();
  const outDir = path.resolve(root, options.out);
  const stagingDir = path.join(outDir, 'rumecode-portable');
  const appDir = path.join(stagingDir, 'app');

  await fs.mkdir(outDir, { recursive: true });
  await fs.rm(stagingDir, { recursive: true, force: true });
  await fs.mkdir(appDir, { recursive: true });

  const portableDir = path.join(root, 'portable');
  for (const name of ['start.mjs', 'update.mjs', 'start.sh', 'start.cmd', 'README.md']) {
    const source = path.join(portableDir, name);
    if (!fsSync.existsSync(source)) continue;
    const destination = path.join(stagingDir, name);
    await fs.copyFile(source, destination);
    if (name.endsWith('.sh') || name.endsWith('.mjs')) {
      await fs.chmod(destination, 0o755).catch(() => undefined);
    }
  }

  const monacoPrepareScript = path.join(root, 'apps', 'web', 'scripts', 'prepare-monaco.mjs');
  if (fsSync.existsSync(monacoPrepareScript)) {
    const prepared = spawnSync(process.execPath, [monacoPrepareScript], {
      cwd: path.join(root, 'apps', 'web'),
      stdio: 'inherit',
    });
    if (prepared.error || prepared.status !== 0) {
      throw new Error('Failed to prepare local Monaco editor assets for the portable build.');
    }
  }

  for (const entry of ROOT_ENTRIES) {
    const source = path.join(root, entry);
    if (!fsSync.existsSync(source)) continue;
    await copyTree(source, path.join(appDir, entry), true);
  }
  // Keep the repository root package.json and configs outside apps/.
  // copyTree was called with isRootCall=true for each allowlisted entry, so
  // root files and directories are included without root-level exclusions.

  const manifest = {
    format: 'rumecode-portable',
    formatVersion: 1,
    version,
    builtAt: new Date().toISOString(),
    repository,
    node: '>=22.12.0',
  };
  await fs.writeFile(
    path.join(stagingDir, 'portable.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8',
  );

  console.log(`Portable staging folder: ${stagingDir}`);
  console.log(`  version:    ${version}`);
  console.log(`  repository: ${repository}`);

  if (options.archives) {
    const tarName = 'rumecode-portable.tar.gz';
    const zipName = 'rumecode-portable.zip';
    const tarPath = path.join(outDir, tarName);
    const zipPath = path.join(outDir, zipName);
    const sumsPath = path.join(outDir, 'SHA256SUMS.txt');
    for (const file of [tarPath, zipPath, sumsPath]) {
      await fs.rm(file, { force: true });
    }

    const tar = spawnSync('tar', ['-czf', tarPath, 'rumecode-portable'], {
      cwd: outDir,
      stdio: 'inherit',
    });
    if (tar.error || tar.status !== 0) {
      throw new Error('Failed to create rumecode-portable.tar.gz (tar is required).');
    }
    const archives = [tarName];

    const zipOk = createZip(outDir, zipPath, 'rumecode-portable');
    if (zipOk) {
      archives.push(zipName);
    } else {
      await fs.rm(zipPath, { force: true }).catch(() => undefined);
      console.warn('Could not create rumecode-portable.zip (zip or bsdtar is required); skipping it.');
    }

    const checksums = [];
    for (const name of archives) {
      checksums.push(`${await sha256File(path.join(outDir, name))}  ${name}`);
    }
    await fs.writeFile(sumsPath, `${checksums.join('\n')}\n`, 'utf8');

    for (const name of archives) {
      console.log(`  ${name}: ${await formatSize(path.join(outDir, name))}`);
    }
    console.log(`  SHA256SUMS.txt: ${sumsPath}`);
  }
}

main().catch((error) => {
  console.error(`Portable build failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
