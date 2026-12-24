#!/usr/bin/env node
/**
 * RumeCode portable updater and update checker.
 *
 * This file has no external dependencies and is used in three ways:
 *   - imported by start.mjs for background update notifications
 *   - imported by start.mjs for `--check-update` and `--update`
 *   - executed directly: `node update.mjs [--check|--update] [--yes] [--json]`
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

export const DEFAULT_REPOSITORY = 'suzz-u/RumeCode';
export const PORTABLE_FORMAT = 'rumecode-portable';
const MANIFEST_NAME = 'portable.json';
const CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const CHECK_TIMEOUT_MS = 8000;
const DOWNLOAD_TIMEOUT_MS = 5 * 60 * 1000;
const MAX_ARCHIVE_BYTES = 250 * 1024 * 1024;
const MAX_NOTES_CHARS = 6000;
const REPOSITORY_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export function isJapaneseLocale(env = process.env) {
  const value = env.LC_ALL || env.LC_MESSAGES || env.LANG || '';
  return /^ja(?:[_.-]|$)/i.test(String(value).trim());
}

export function normalizeVersionTag(value) {
  let text = String(value ?? '').trim();
  if (text.startsWith('v') || text.startsWith('V')) text = text.slice(1);
  const plus = text.indexOf('+');
  if (plus !== -1) text = text.slice(0, plus);
  return text.trim();
}

function parseVersion(value) {
  const normalized = normalizeVersionTag(value);
  if (!normalized) return null;
  const dash = normalized.indexOf('-');
  const coreText = dash === -1 ? normalized : normalized.slice(0, dash);
  const preText = dash === -1 ? '' : normalized.slice(dash + 1);
  const core = coreText.split('.').map((part) => {
    const match = /^\d+/.exec(part.trim());
    return match ? Number.parseInt(match[0], 10) : Number.NaN;
  });
  if (core.length === 0 || core.some((part) => !Number.isFinite(part))) return null;
  const pre = preText
    ? preText.split('.').map((part) => part.trim()).filter(Boolean)
    : [];
  return { core, pre };
}

function comparePrerelease(left, right) {
  if (left.length === 0 && right.length === 0) return 0;
  if (left.length === 0) return 1;
  if (right.length === 0) return -1;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const a = left[index];
    const b = right[index];
    if (a === undefined) return -1;
    if (b === undefined) return 1;
    const aNum = /^\d+$/.test(a);
    const bNum = /^\d+$/.test(b);
    if (aNum && bNum) {
      const diff = Number.parseInt(a, 10) - Number.parseInt(b, 10);
      if (diff !== 0) return diff < 0 ? -1 : 1;
    } else if (aNum !== bNum) {
      return aNum ? -1 : 1;
    } else if (a !== b) {
      return a < b ? -1 : 1;
    }
  }
  return 0;
}

export function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a && !b) return 0;
  if (!a) return -1;
  if (!b) return 1;
  const length = Math.max(a.core.length, b.core.length, 3);
  for (let index = 0; index < length; index += 1) {
    const diff = (a.core[index] ?? 0) - (b.core[index] ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  const pre = comparePrerelease(a.pre, b.pre);
  if (pre !== 0) return pre < 0 ? -1 : 1;
  return 0;
}

export function isNewerVersion(candidate, current) {
  return compareVersions(candidate, current) > 0;
}

function readJsonFileSync(filePath) {
  try {
    return JSON.parse(fsSync.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Detects whether the launcher is running from an extracted portable release
 * or from a source checkout. The launcher directory is the directory that
 * contains start.mjs / update.mjs.
 */
export function resolvePortableLayout(launcherDir) {
  const dir = path.resolve(launcherDir);
  const manifestPath = path.join(dir, MANIFEST_NAME);
  const packagedAppDir = path.join(dir, 'app');
  if (
    fsSync.existsSync(manifestPath) &&
    fsSync.existsSync(path.join(packagedAppDir, 'package.json'))
  ) {
    const manifest = readJsonFileSync(manifestPath);
    return {
      mode: 'packaged',
      portableRoot: dir,
      appRoot: packagedAppDir,
      dataDir: path.join(dir, 'data'),
      manifestPath,
      manifest,
      cacheFile: path.join(dir, 'data', 'update-check.json'),
    };
  }
  const repoRoot = path.resolve(dir, '..');
  if (
    fsSync.existsSync(path.join(repoRoot, 'package.json')) &&
    fsSync.existsSync(path.join(repoRoot, 'apps'))
  ) {
    const dataDir = path.join(repoRoot, 'portable-data');
    return {
      mode: 'source',
      portableRoot: repoRoot,
      appRoot: repoRoot,
      dataDir,
      manifestPath: null,
      manifest: null,
      cacheFile: path.join(dataDir, 'update-check.json'),
    };
  }
  return {
    mode: 'unknown',
    portableRoot: dir,
    appRoot: dir,
    dataDir: path.join(dir, 'data'),
    manifestPath: null,
    manifest: null,
    cacheFile: path.join(dir, 'data', 'update-check.json'),
  };
}

export function readCurrentVersion(layout) {
  if (layout.manifest && typeof layout.manifest.version === 'string' && layout.manifest.version) {
    return layout.manifest.version;
  }
  const pkg = readJsonFileSync(path.join(layout.appRoot, 'package.json'));
  if (pkg && typeof pkg.version === 'string' && pkg.version) return pkg.version;
  return '0.0.0';
}

export function resolveUpdateRepository(layout, env = process.env) {
  const fromEnv =
    typeof env.RUMECODE_UPDATE_REPOSITORY === 'string'
      ? env.RUMECODE_UPDATE_REPOSITORY.trim()
      : '';
  if (fromEnv) return fromEnv;
  if (layout.manifest && typeof layout.manifest.repository === 'string' && layout.manifest.repository) {
    return layout.manifest.repository;
  }
  return DEFAULT_REPOSITORY;
}

function errorResult(code, message) {
  return { ok: false, error: { code, message } };
}

export async function fetchLatestRelease(repository, options = {}) {
  const repo = String(repository ?? '').trim();
  const version = options.version ?? '0.0.0';
  const timeoutMs = options.timeoutMs ?? CHECK_TIMEOUT_MS;
  if (!REPOSITORY_PATTERN.test(repo)) {
    return errorResult(
      'INVALID_REPOSITORY',
      'The update repository must use the owner/name format.',
    );
  }
  const [owner, name] = repo.split('/');
  let response;
  try {
    response = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/releases/latest`,
      {
        headers: {
          accept: 'application/vnd.github+json',
          'x-github-api-version': '2022-11-28',
          'user-agent': `RumeCode-Portable/${version}`,
        },
        signal: AbortSignal.timeout(timeoutMs),
      },
    );
  } catch (error) {
    const isTimeout =
      error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    return errorResult(
      isTimeout ? 'UPDATE_CHECK_TIMEOUT' : 'UPDATE_CHECK_FAILED',
      isTimeout
        ? 'The update check timed out.'
        : 'Could not reach GitHub to check for updates.',
    );
  }
  if (response.status === 404) {
    return errorResult(
      'RELEASE_NOT_FOUND',
      `No published release was found for ${repo}.`,
    );
  }
  if (response.status === 403 || response.status === 429) {
    return errorResult(
      'UPDATE_RATE_LIMITED',
      'GitHub API rate limit reached. Try again later.',
    );
  }
  if (!response.ok) {
    return errorResult('UPDATE_HTTP_ERROR', `GitHub returned HTTP ${response.status}.`);
  }
  let payload;
  try {
    payload = await response.json();
  } catch {
    return errorResult('UPDATE_BAD_RESPONSE', 'GitHub returned an invalid response.');
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return errorResult('UPDATE_BAD_RESPONSE', 'GitHub returned an invalid response.');
  }
  const tagName = typeof payload.tag_name === 'string' ? payload.tag_name.trim() : '';
  const latestVersion = normalizeVersionTag(tagName);
  if (!tagName || !/^\d/.test(latestVersion)) {
    return errorResult(
      'UPDATE_BAD_RESPONSE',
      'The latest release did not include a valid version tag.',
    );
  }
  const assets = [];
  if (Array.isArray(payload.assets)) {
    for (const entry of payload.assets) {
      if (assets.length >= 30) break;
      if (!entry || typeof entry !== 'object') continue;
      const assetName = typeof entry.name === 'string' ? entry.name.trim() : '';
      const url =
        typeof entry.browser_download_url === 'string'
          ? entry.browser_download_url.trim()
          : '';
      if (!assetName || !/^https:\/\//i.test(url)) continue;
      assets.push({
        name: assetName.slice(0, 200),
        url,
        size:
          typeof entry.size === 'number' && Number.isFinite(entry.size)
            ? Math.max(0, Math.trunc(entry.size))
            : 0,
      });
    }
  }
  let notes =
    typeof payload.body === 'string' && payload.body.trim() ? payload.body.trim() : null;
  if (notes && notes.length > MAX_NOTES_CHARS) {
    notes = `${notes.slice(0, MAX_NOTES_CHARS - 1)}…`;
  }
  return {
    ok: true,
    release: {
      tagName,
      version: latestVersion,
      url:
        typeof payload.html_url === 'string' && /^https:\/\//i.test(payload.html_url)
          ? payload.html_url
          : `https://github.com/${repo}/releases`,
      name:
        typeof payload.name === 'string' && payload.name.trim()
          ? payload.name.trim().slice(0, 200)
          : null,
      publishedAt:
        typeof payload.published_at === 'string' && payload.published_at.trim()
          ? payload.published_at.trim()
          : null,
      notes,
      assets,
    },
  };
}

function baseUpdateResult(currentVersion, repository) {
  return {
    currentVersion,
    repository,
    checkedAt: Date.now(),
    fromCache: false,
    latestVersion: null,
    updateAvailable: false,
    releaseUrl: null,
    releaseName: null,
    publishedAt: null,
    notes: null,
    assets: [],
    error: null,
  };
}

export async function checkForUpdates(options = {}) {
  const repository = String(options.repository ?? DEFAULT_REPOSITORY).trim();
  const currentVersion = options.currentVersion ?? '0.0.0';
  const cacheFile = options.cacheFile ?? null;
  const force = Boolean(options.force);
  const timeoutMs = options.timeoutMs ?? CHECK_TIMEOUT_MS;

  if (!force && cacheFile) {
    try {
      const cached = JSON.parse(await fs.readFile(cacheFile, 'utf8'));
      if (
        cached &&
        cached.repository === repository &&
        cached.result &&
        typeof cached.checkedAt === 'number' &&
        Date.now() - cached.checkedAt < CACHE_TTL_MS
      ) {
        const latestVersion = cached.result.latestVersion ?? null;
        return {
          currentVersion,
          repository,
          checkedAt: cached.checkedAt,
          fromCache: true,
          latestVersion,
          updateAvailable: Boolean(
            latestVersion && isNewerVersion(latestVersion, currentVersion),
          ),
          releaseUrl: cached.result.releaseUrl ?? null,
          releaseName: cached.result.releaseName ?? null,
          publishedAt: cached.result.publishedAt ?? null,
          notes: cached.result.notes ?? null,
          assets: Array.isArray(cached.result.assets) ? cached.result.assets : [],
          error: null,
        };
      }
    } catch {
      // Missing or invalid cache is ignored.
    }
  }

  const fetched = await fetchLatestRelease(repository, { timeoutMs, version: currentVersion });
  if (!fetched.ok) {
    return { ...baseUpdateResult(currentVersion, repository), error: fetched.error };
  }
  const release = fetched.release;
  const result = {
    ...baseUpdateResult(currentVersion, repository),
    latestVersion: release.version,
    updateAvailable: isNewerVersion(release.version, currentVersion),
    releaseUrl: release.url,
    releaseName: release.name,
    publishedAt: release.publishedAt,
    notes: release.notes,
    assets: release.assets,
  };
  if (cacheFile) {
    try {
      await fs.mkdir(path.dirname(cacheFile), { recursive: true });
      await fs.writeFile(
        cacheFile,
        JSON.stringify(
          {
            checkedAt: result.checkedAt,
            repository,
            result: {
              latestVersion: result.latestVersion,
              updateAvailable: result.updateAvailable,
              releaseUrl: result.releaseUrl,
              releaseName: result.releaseName,
              publishedAt: result.publishedAt,
              notes: result.notes,
              assets: result.assets,
            },
          },
          null,
          2,
        ),
        'utf8',
      );
    } catch {
      // Caching is best effort only.
    }
  }
  return result;
}

export function formatUpdateNotice(result, options = {}) {
  if (!result || result.error || !result.updateAvailable || !result.latestVersion) {
    return null;
  }
  const japanese = Boolean(options.japanese);
  const packaged = options.packaged !== false;
  const latest = result.latestVersion;
  const current = result.currentVersion;
  if (packaged) {
    return japanese
      ? `アップデートがあります: v${latest}（現在 v${current}）。RumeCodeを停止して ./start.sh --update（Windows: start.cmd --update）を実行してください。`
      : `Update available: v${latest} (current v${current}). Stop RumeCode and run ./start.sh --update (Windows: start.cmd --update).`;
  }
  return japanese
    ? `アップデートがあります: v${latest}（現在 v${current}）。${result.releaseUrl ?? ''}`.trim()
    : `Update available: v${latest} (current v${current}). ${result.releaseUrl ?? ''}`.trim();
}

export function selectPortableAsset(assets, platform = process.platform) {
  const list = Array.isArray(assets) ? assets : [];
  const preferred =
    platform === 'win32'
      ? ['rumecode-portable.zip', 'rumecode-portable.tar.gz']
      : ['rumecode-portable.tar.gz', 'rumecode-portable.zip'];
  for (const name of preferred) {
    const exact = list.find((asset) => asset.name === name);
    if (exact) return exact;
  }
  for (const name of preferred) {
    const extension = name.slice('rumecode-portable'.length);
    const match = list.find(
      (asset) => asset.name.startsWith('rumecode-portable') && asset.name.endsWith(extension),
    );
    if (match) return match;
  }
  return null;
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = fsSync.createReadStream(filePath);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function parseChecksums(text) {
  const map = new Map();
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /^([a-fA-F0-9]{64})\s+\*?(.+)$/.exec(line);
    if (match) map.set(path.basename(match[2].trim()), match[1].toLowerCase());
  }
  return map;
}

async function fetchText(url, options = {}) {
  const version = options.version ?? '0.0.0';
  const timeoutMs = options.timeoutMs ?? CHECK_TIMEOUT_MS;
  const response = await fetch(url, {
    headers: { 'user-agent': `RumeCode-Portable/${version}` },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new Error(`Request failed (HTTP ${response.status}).`);
  }
  const text = await response.text();
  return text.length > 200_000 ? text.slice(0, 200_000) : text;
}

async function downloadFile(url, destination, options = {}) {
  const version = options.version ?? '0.0.0';
  const timeoutMs = options.timeoutMs ?? DOWNLOAD_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? MAX_ARCHIVE_BYTES;
  let response;
  try {
    response = await fetch(url, {
      headers: { 'user-agent': `RumeCode-Portable/${version}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const isTimeout =
      error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    throw new Error(isTimeout ? 'The download timed out.' : 'Could not start the download.');
  }
  if (!response.ok || !response.body) {
    throw new Error(`Download failed (HTTP ${response.status}).`);
  }
  const contentLength = Number(response.headers.get('content-length') ?? '0');
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new Error('The downloaded archive is too large.');
  }
  let received = 0;
  const limiter = new Transform({
    transform(chunk, _encoding, callback) {
      received += chunk.length;
      if (received > maxBytes) {
        callback(new Error('The downloaded archive is too large.'));
        return;
      }
      callback(null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(response.body), limiter, fsSync.createWriteStream(destination));
}

function runCommand(command, args, options = {}) {
  const allowFailure = Boolean(options.allowFailure);
  const result = spawnSync(command, args, { encoding: 'utf8' });
  if (result.error) {
    if (allowFailure) return { ok: false, error: result.error };
    throw new Error(`${command} failed: ${result.error.message}`);
  }
  if (result.status !== 0) {
    if (allowFailure) return { ok: false, status: result.status };
    const detail = (result.stderr || result.stdout || '').trim().slice(0, 300);
    throw new Error(
      `${command} exited with code ${result.status}${detail ? `: ${detail}` : ''}`,
    );
  }
  return { ok: true };
}

async function extractArchive(archivePath, destination) {
  await fs.mkdir(destination, { recursive: true });
  const lower = archivePath.toLowerCase();
  if (lower.endsWith('.tar.gz') || lower.endsWith('.tgz')) {
    runCommand('tar', ['-xzf', archivePath, '-C', destination]);
    return;
  }
  if (lower.endsWith('.zip')) {
    if (process.platform === 'win32') {
      const tarResult = runCommand('tar', ['-xf', archivePath, '-C', destination], {
        allowFailure: true,
      });
      if (tarResult.ok) return;
      const quote = (value) => `'${value.replace(/'/g, "''")}'`;
      runCommand('powershell', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Expand-Archive -LiteralPath ${quote(archivePath)} -DestinationPath ${quote(destination)} -Force`,
      ]);
      return;
    }
    const unzip = runCommand('unzip', ['-q', archivePath, '-d', destination], {
      allowFailure: true,
    });
    if (unzip.ok) return;
    const bsdtar = runCommand('tar', ['-xf', archivePath, '-C', destination], {
      allowFailure: true,
    });
    if (bsdtar.ok) return;
    throw new Error(
      'Could not extract the ZIP archive. Install unzip or publish the tar.gz archive.',
    );
  }
  throw new Error('Unsupported archive format.');
}

async function findExtractedRoot(extractDir) {
  if (fsSync.existsSync(path.join(extractDir, MANIFEST_NAME))) return extractDir;
  const entries = await fs.readdir(extractDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const candidate = path.join(extractDir, entry.name);
    if (fsSync.existsSync(path.join(candidate, MANIFEST_NAME))) return candidate;
  }
  return null;
}

async function applyRelease(newRoot, layout) {
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '');
  const entries = await fs.readdir(newRoot, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === 'data') continue;
    const source = path.join(newRoot, entry.name);
    const target = path.join(layout.portableRoot, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node' && fsSync.existsSync(target)) continue;
      const backup = path.join(layout.portableRoot, `${entry.name}.old-${stamp}`);
      if (fsSync.existsSync(target)) {
        await fs.rename(target, backup);
      }
      try {
        await fs.rename(source, target);
      } catch (error) {
        if (!fsSync.existsSync(target) && fsSync.existsSync(backup)) {
          await fs.rename(backup, target).catch(() => undefined);
        }
        throw error;
      }
      if (fsSync.existsSync(backup)) {
        await fs.rm(backup, { recursive: true, force: true }).catch(() => undefined);
      }
    } else if (entry.isFile()) {
      const temp = `${target}.new-${stamp}`;
      await fs.copyFile(source, temp);
      try {
        await fs.rename(temp, target);
      } catch (error) {
        try {
          await fs.rm(target, { force: true });
          await fs.rename(temp, target);
        } catch {
          await fs.rm(temp, { force: true }).catch(() => undefined);
          throw error;
        }
      }
      if (process.platform !== 'win32' && (entry.name === 'start.sh' || entry.name.endsWith('.mjs'))) {
        await fs.chmod(target, 0o755).catch(() => undefined);
      }
    }
  }
}

export async function runUpdateCli(options = {}) {
  const launcherDir = options.launcherDir ?? path.dirname(fileURLToPath(import.meta.url));
  const layout = options.layout ?? resolvePortableLayout(launcherDir);
  const repository = options.repository ?? resolveUpdateRepository(layout);
  const japanese = options.japanese ?? isJapaneseLocale();
  const assumeYes = Boolean(options.assumeYes);
  const checkOnly = Boolean(options.checkOnly);
  const json = Boolean(options.json);
  const log = options.log ?? ((line) => console.log(line));
  const tr = (en, ja) => (japanese ? ja : en);
  const currentVersion = readCurrentVersion(layout);
  const modeLabel =
    layout.mode === 'packaged'
      ? tr('portable', 'ポータブル')
      : layout.mode === 'source'
        ? tr('source checkout', 'ソースチェックアウト')
        : tr('unknown', '不明');

  if (checkOnly) {
    const result = await checkForUpdates({
      repository,
      currentVersion,
      cacheFile: layout.cacheFile,
      force: true,
      timeoutMs: CHECK_TIMEOUT_MS,
    });
    if (json) {
      log(JSON.stringify(result, null, 2));
      return result.error ? 1 : 0;
    }
    log(tr(`RumeCode ${currentVersion} (${modeLabel})`, `RumeCode ${currentVersion}（${modeLabel}）`));
    if (result.error) {
      log(tr(`Update check failed: ${result.error.message}`, `アップデート確認に失敗しました: ${result.error.message}`));
      return 1;
    }
    log(
      tr(
        `Latest release: v${result.latestVersion}`,
        `最新リリース: v${result.latestVersion}`,
      ),
    );
    if (result.updateAvailable) {
      log(
        tr(
          `Update available: v${result.latestVersion} (current v${currentVersion})`,
          `アップデートがあります: v${result.latestVersion}（現在 v${currentVersion}）`,
        ),
      );
      if (result.releaseUrl) {
        log(tr(`Release page: ${result.releaseUrl}`, `リリースページ: ${result.releaseUrl}`));
      }
      const portableAssets = (result.assets ?? []).filter((asset) =>
        asset.name.startsWith('rumecode-portable'),
      );
      for (const asset of portableAssets) {
        log(`  - ${asset.name}: ${asset.url}`);
      }
      if (layout.mode === 'packaged') {
        log(tr('Run with --update to install it.', '--update で更新できます。'));
      } else {
        log(
          tr(
            'Source checkout: run git pull and pnpm install --no-frozen-lockfile.',
            'ソース実行: git pull と pnpm install --no-frozen-lockfile を実行してください。',
          ),
        );
      }
    } else {
      log(tr('You are on the latest version.', '最新版です。'));
    }
    return 0;
  }

  if (layout.mode !== 'packaged') {
    const result = await checkForUpdates({
      repository,
      currentVersion,
      cacheFile: layout.cacheFile,
      force: true,
      timeoutMs: CHECK_TIMEOUT_MS,
    });
    if (result.error) {
      log(
        tr(
          `Update check failed: ${result.error.message}`,
          `アップデート確認に失敗しました: ${result.error.message}`,
        ),
      );
    } else if (result.updateAvailable && result.latestVersion) {
      log(
        tr(
          `Update available: v${result.latestVersion} (current v${currentVersion})`,
          `アップデートがあります: v${result.latestVersion}（現在 v${currentVersion}）`,
        ),
      );
      if (result.releaseUrl) {
        log(tr(`Release page: ${result.releaseUrl}`, `リリースページ: ${result.releaseUrl}`));
      }
    } else {
      log(tr('You are on the latest version.', '最新版です。'));
    }
    log(
      tr(
        'This is a source checkout, so it is not replaced automatically. Run: git pull && pnpm install --no-frozen-lockfile',
        'ソースチェックアウトのため自動置き換えは行いません。git pull && pnpm install --no-frozen-lockfile を実行してください。',
      ),
    );
    return result.error ? 1 : 0;
  }

  log(tr('Checking for updates…', 'アップデートを確認しています…'));
  const result = await checkForUpdates({
    repository,
    currentVersion,
    cacheFile: layout.cacheFile,
    force: true,
    timeoutMs: CHECK_TIMEOUT_MS,
  });
  if (result.error) {
    log(tr(`Update check failed: ${result.error.message}`, `アップデート確認に失敗しました: ${result.error.message}`));
    return 1;
  }
  if (!result.updateAvailable || !result.latestVersion) {
    log(tr(`RumeCode ${currentVersion} is already up to date.`, `RumeCode ${currentVersion} は最新版です。`));
    return 0;
  }
  const asset = selectPortableAsset(result.assets ?? []);
  if (!asset) {
    log(
      tr(
        'This release does not contain a portable archive (rumecode-portable.tar.gz or .zip).',
        'このリリースにはポータブル版のアーカイブ（rumecode-portable.tar.gz または .zip）が含まれていません。',
      ),
    );
    if (result.releaseUrl) {
      log(tr(`Release page: ${result.releaseUrl}`, `リリースページ: ${result.releaseUrl}`));
    }
    return 1;
  }

  if (!assumeYes) {
    log(
      tr(
        `Update RumeCode from v${currentVersion} to v${result.latestVersion}?`,
        `RumeCode を v${currentVersion} から v${result.latestVersion} に更新しますか？`,
      ),
    );
    log(tr(`Archive: ${asset.name}`, `アーカイブ: ${asset.name}`));
    log(
      tr(
        `Your data folder is kept: ${layout.dataDir}`,
        `データフォルダーは保持されます: ${layout.dataDir}`,
      ),
    );
    log(
      tr(
        'Stop RumeCode before updating if it is running.',
        '実行中の場合は先に RumeCode を停止してください。',
      ),
    );
    if (!process.stdin.isTTY) {
      log(tr('Re-run with --yes to confirm in a non-interactive shell.', '非対話環境では --yes を付けて再実行してください。'));
      return 1;
    }
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    let answer = '';
    try {
      answer = await prompt.question(tr('Proceed? [y/N] ', '続行しますか？ [y/N] '));
    } finally {
      prompt.close();
    }
    if (!/^y(es)?$/i.test(answer.trim())) {
      log(tr('Update cancelled.', '更新をキャンセルしました。'));
      return 0;
    }
  }

  let tempDir = null;
  try {
    tempDir = await fs.mkdtemp(path.join(layout.portableRoot, '.update-'));
    const safeName = asset.name.replace(/[^\w.-]/g, '_') || 'rumecode-portable.archive';
    const archivePath = path.join(tempDir, safeName);
    log(tr(`Downloading ${asset.name}…`, `${asset.name} をダウンロードしています…`));
    await downloadFile(asset.url, archivePath, {
      version: currentVersion,
      timeoutMs: DOWNLOAD_TIMEOUT_MS,
    });

    const sumsAsset = (result.assets ?? []).find((item) => item.name === 'SHA256SUMS.txt');
    if (sumsAsset) {
      let checksumText;
      try {
        checksumText = await fetchText(sumsAsset.url, {
          version: currentVersion,
          timeoutMs: CHECK_TIMEOUT_MS,
        });
      } catch (error) {
        throw new Error(
          tr(
            `Could not download SHA256SUMS.txt: ${error instanceof Error ? error.message : String(error)}`,
            `SHA256SUMS.txt を取得できませんでした: ${error instanceof Error ? error.message : String(error)}`,
          ),
        );
      }
      const expected = parseChecksums(checksumText).get(asset.name);
      if (expected) {
        const actual = await sha256File(archivePath);
        if (actual !== expected) {
          throw new Error(
            tr('Checksum verification failed.', 'チェックサム検証に失敗しました。'),
          );
        }
        log(tr('Checksum verified.', 'チェックサムを確認しました。'));
      } else {
        log(
          tr(
            'SHA256SUMS.txt does not list this archive; skipping checksum verification.',
            'SHA256SUMS.txt にこのアーカイブの記載がないため、チェックサム検証をスキップします。',
          ),
        );
      }
    } else {
      log(
        tr(
          'SHA256SUMS.txt was not found in the release; skipping checksum verification.',
          'リリースに SHA256SUMS.txt がないため、チェックサム検証をスキップします。',
        ),
      );
    }

    const extractDir = path.join(tempDir, 'extracted');
    await extractArchive(archivePath, extractDir);
    const newRoot = await findExtractedRoot(extractDir);
    if (!newRoot) {
      throw new Error(
        tr(
          'The downloaded archive has an unexpected layout (portable.json was not found).',
          'ダウンロードしたアーカイブの構成が想定と異なります（portable.json が見つかりません）。',
        ),
      );
    }
    const manifest = readJsonFileSync(path.join(newRoot, MANIFEST_NAME));
    if (!manifest || manifest.format !== PORTABLE_FORMAT || typeof manifest.version !== 'string') {
      throw new Error(
        tr('The downloaded archive does not contain a valid portable manifest.', 'アーカイブに有効なポータブル用マニフェストがありません。'),
      );
    }
    if (normalizeVersionTag(manifest.version) !== result.latestVersion) {
      throw new Error(
        tr(
          `Archive version ${manifest.version} does not match the release version ${result.latestVersion}.`,
          `アーカイブのバージョン ${manifest.version} がリリースのバージョン ${result.latestVersion} と一致しません。`,
        ),
      );
    }
    if (!fsSync.existsSync(path.join(newRoot, 'app', 'package.json'))) {
      throw new Error(
        tr('The downloaded archive is missing the application folder.', 'アーカイブにアプリケーションフォルダーがありません。'),
      );
    }
    await applyRelease(newRoot, layout);
    log(
      tr(
        `Updated RumeCode to v${result.latestVersion}. Start it again with start.sh (Windows: start.cmd). Your data folder was kept.`,
        `RumeCode を v${result.latestVersion} に更新しました。start.sh（Windows: start.cmd）で起動し直してください。データフォルダーは保持されています。`,
      ),
    );
    return 0;
  } catch (error) {
    log(
      tr(
        `Update failed: ${error instanceof Error ? error.message : String(error)}`,
        `更新に失敗しました: ${error instanceof Error ? error.message : String(error)}`,
      ),
    );
    return 1;
  } finally {
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

function helpText(japanese) {
  if (japanese) {
    return `RumeCode ポータブル版 アップデーター

使い方:
  node update.mjs --check [--json]        最新リリースを確認
  node update.mjs --update [--yes]        ポータブル版を更新（data/ は保持）
  node update.mjs --help                  このヘルプ

start.mjs 経由でも実行できます:
  start.sh --check-update / start.cmd --check-update
  start.sh --update / start.cmd --update
`;
  }
  return `RumeCode portable updater

Usage:
  node update.mjs --check [--json]        Check the latest release
  node update.mjs --update [--yes]        Update a packaged portable install (keeps data/)
  node update.mjs --help                  Show this help

The launcher can run the same commands:
  start.sh --check-update / start.cmd --check-update
  start.sh --update / start.cmd --update
`;
}

async function cliMain(argv) {
  const japanese = isJapaneseLocale();
  const tr = (en, ja) => (japanese ? ja : en);
  let checkOnly = false;
  let update = false;
  let assumeYes = false;
  let json = false;
  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') {
      console.log(helpText(japanese));
      return 0;
    }
    if (arg === '--check' || arg === '--check-update') checkOnly = true;
    else if (arg === '--update') update = true;
    else if (arg === '--yes' || arg === '-y') assumeYes = true;
    else if (arg === '--json') json = true;
    else {
      console.error(tr(`Unknown option: ${arg}`, `不明なオプション: ${arg}`));
      return 2;
    }
  }
  if (update) checkOnly = false;
  if (!update && !checkOnly) checkOnly = true;
  const layout = resolvePortableLayout(path.dirname(fileURLToPath(import.meta.url)));
  return runUpdateCli({
    layout,
    repository: resolveUpdateRepository(layout),
    japanese,
    assumeYes,
    checkOnly,
    json,
  });
}

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  cliMain(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
}
