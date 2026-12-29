#!/usr/bin/env node
/**
 * RumeCode portable launcher.
 *
 * Starts the API, runner and Web UI as child processes with all data kept
 * inside one data directory. Works from a source checkout
 * (`node portable/start.mjs`) and from an extracted portable release
 * (`start.sh`, `start.cmd`, or `node start.mjs`).
 */

import { spawn, spawnSync } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkForUpdates,
  formatUpdateNotice,
  isJapaneseLocale,
  readCurrentVersion,
  resolvePortableLayout,
  resolveUpdateRepository,
  runUpdateCli,
} from './update.mjs';

const JAPANESE = isJapaneseLocale();
const tr = (en, ja) => (JAPANESE ? ja : en);
const launcherDir = path.dirname(fileURLToPath(import.meta.url));
const layout = resolvePortableLayout(launcherDir);
const repository = resolveUpdateRepository(layout);
const currentVersion = readCurrentVersion(layout);
const children = [];
let shuttingDown = false;
let shutdownCode = 0;
let dataDirForRestart = null;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseArgs(argv) {
  const options = {
    port: null,
    host: '127.0.0.1',
    dataDir: null,
    open: true,
    dev: false,
    production: false,
    updateCheck: true,
    checkUpdate: false,
    update: false,
    yes: false,
    json: false,
    help: false,
    version: false,
  };
  const takeValue = (index, flag) => {
    const value = argv[index];
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`Missing value for ${flag}`);
    }
    return value;
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--version' || arg === '-v') options.version = true;
    else if (arg === '--no-open') options.open = false;
    else if (arg === '--dev') options.dev = true;
    else if (arg === '--production' || arg === '--prod') options.production = true;
    else if (arg === '--no-update-check') options.updateCheck = false;
    else if (arg === '--check-update') options.checkUpdate = true;
    else if (arg === '--update') options.update = true;
    else if (arg === '--yes' || arg === '-y') options.yes = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--port' || arg === '-p') {
      const raw = takeValue(index + 1, arg);
      index += 1;
      const port = Number(raw);
      if (!Number.isInteger(port) || port < 1024 || port > 65535) {
        throw new Error('--port must be an integer between 1024 and 65535');
      }
      options.port = port;
    } else if (arg.startsWith('--port=')) {
      const port = Number(arg.slice('--port='.length));
      if (!Number.isInteger(port) || port < 1024 || port > 65535) {
        throw new Error('--port must be an integer between 1024 and 65535');
      }
      options.port = port;
    } else if (arg === '--host') {
      const host = takeValue(index + 1, arg);
      index += 1;
      if (!/^[A-Za-z0-9.:[\]-]+$/.test(host)) throw new Error('Invalid --host value');
      options.host = host;
    } else if (arg.startsWith('--host=')) {
      const host = arg.slice('--host='.length);
      if (!host || !/^[A-Za-z0-9.:[\]-]+$/.test(host)) throw new Error('Invalid --host value');
      options.host = host;
    } else if (arg === '--data-dir') {
      const dir = takeValue(index + 1, arg);
      index += 1;
      options.dataDir = path.resolve(dir);
    } else if (arg.startsWith('--data-dir=')) {
      options.dataDir = path.resolve(arg.slice('--data-dir='.length));
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return options;
}

function helpText() {
  if (JAPANESE) {
    return `RumeCode ポータブルランチャー

使い方:
  node portable/start.mjs [オプション]     （ソースチェックアウトから）
  start.sh [オプション] / start.cmd [オプション] （ポータブル版フォルダーから）

オプション:
  -p, --port <port>      Webポート（既定: 18080 から空いているポート）
      --host <host>      Webのバインド先（既定: 127.0.0.1）
      --data-dir <dir>   データフォルダー（既定: portable-data/ または data/）
      --no-open          ブラウザーを自動で開かない
      --dev              Web UIをNext.js開発モードで起動
      --production       本番モードで起動（Webビルドが必要）
      --no-update-check  起動時のアップデート確認を行わない
      --check-update     GitHub Releases の最新版を確認して表示
      --update           ポータブル版を更新（data/ は保持）
  -y, --yes              確認なしで更新する
      --json             --check-update の結果をJSONで出力
  -v, --version          バージョンを表示
  -h, --help             このヘルプを表示

環境変数:
  RUMECODE_UPDATE_REPOSITORY   アップデート確認用のGitHubリポジトリ（owner/name）
  RUMECODE_PORTABLE_DATA_DIR   データフォルダーの既定値
  RUMECODE_PORT                Webポートの既定値（--port 未指定時）
  RUMECODE_COOKIE_SECURE=true  HTTPSのリバースプロキシ経由で使う場合
`;
  }
  return `RumeCode portable launcher

Usage:
  node portable/start.mjs [options]        (from a source checkout)
  start.sh [options] / start.cmd [options] (from an extracted portable release)

Options:
  -p, --port <port>      Web port (default: first free port from 18080)
      --host <host>      Web bind address (default: 127.0.0.1)
      --data-dir <dir>   Data directory (default: portable-data/ or data/)
      --no-open          Do not open the browser automatically
      --dev              Run the Web UI in Next.js development mode
      --production       Run the Web UI in production mode (requires a build)
      --no-update-check  Skip the background update check at startup
      --check-update     Check GitHub Releases and print the result
      --update           Update a packaged portable install (keeps data/)
  -y, --yes              Confirm updates without asking
      --json             Output --check-update results as JSON
  -v, --version          Print the version
  -h, --help             Show this help

Environment:
  RUMECODE_UPDATE_REPOSITORY   GitHub repo (owner/name) for update checks
  RUMECODE_PORTABLE_DATA_DIR   Default data directory
  RUMECODE_PORT                Default Web port when --port is not given
  RUMECODE_COOKIE_SECURE=true  When serving the Web UI through HTTPS
`;
}

function commandExists(command) {
  const result = spawnSync(command, ['--version'], {
    stdio: 'ignore',
    shell: process.platform === 'win32',
  });
  return !result.error && result.status === 0;
}

function dependenciesPresent(appRoot) {
  const checks = [
    'apps/api/node_modules/tsx/package.json',
    'apps/runner/node_modules/tsx/package.json',
    'apps/web/node_modules/next/package.json',
    'packages/database/node_modules/better-sqlite3/package.json',
  ];
  return checks.every((relative) => fsSync.existsSync(path.join(appRoot, relative)));
}

function ensureDependencies(appRoot) {
  if (dependenciesPresent(appRoot)) return;
  console.log(
    tr(
      'Dependencies are not installed yet. Running pnpm install (first run only)…',
      '依存関係が未インストールのため pnpm install を実行します（初回のみ）…',
    ),
  );
  const hasLockfile = fsSync.existsSync(path.join(appRoot, 'pnpm-lock.yaml'));
  const installArgs = ['install', hasLockfile ? '--frozen-lockfile' : '--no-frozen-lockfile'];
  const isWindows = process.platform === 'win32';
  const candidates = [
    { command: 'pnpm', args: installArgs },
    { command: 'corepack', args: ['pnpm', ...installArgs] },
    { command: 'npx', args: ['--yes', 'pnpm@12.30.1', ...installArgs] },
  ];
  let lastError = null;
  for (const candidate of candidates) {
    if (!commandExists(candidate.command)) continue;
    console.log(`  $ ${candidate.command} ${candidate.args.join(' ')}`);
    const result = spawnSync(candidate.command, candidate.args, {
      cwd: appRoot,
      stdio: 'inherit',
      shell: isWindows,
    });
    if (!result.error && result.status === 0 && dependenciesPresent(appRoot)) return;
    lastError = result.error ?? new Error(`exit code ${result.status}`);
  }
  if (dependenciesPresent(appRoot)) return;
  throw new Error(
    tr(
      `Dependency installation failed (${lastError ? lastError.message : 'pnpm was not found'}). Install Node.js 22.12+ and pnpm (or enable Corepack) and try again.`,
      `依存関係のインストールに失敗しました（${lastError ? lastError.message : 'pnpm が見つかりません'}）。Node.js 22.12以上と pnpm（または Corepack）を用意して再実行してください。`,
    ),
  );
}

function ensureWebAssets(appRoot) {
  const webDir = path.join(appRoot, 'apps', 'web');
  const script = path.join(webDir, 'scripts', 'prepare-monaco.mjs');
  if (!fsSync.existsSync(script)) return;
  const result = spawnSync(process.execPath, [script], {
    cwd: webDir,
    stdio: 'inherit',
  });
  if (result.error || result.status !== 0) {
    throw new Error(
      tr(
        'Could not prepare the local Monaco editor assets for the Web UI.',
        'Web UI 用のローカル Monaco エディターアセットを準備できませんでした。',
      ),
    );
  }
}

async function prepareDataDir(dataDir) {
  const dirs = {
    root: dataDir,
    secrets: path.join(dataDir, 'secrets'),
    workspaces: path.join(dataDir, 'workspaces'),
    uploads: path.join(dataDir, 'uploads'),
    logs: path.join(dataDir, 'logs'),
  };
  try {
    await fs.mkdir(dirs.root, { recursive: true });
    for (const dir of [dirs.secrets, dirs.workspaces, dirs.uploads, dirs.logs]) {
      await fs.mkdir(dir, { recursive: true });
    }
    if (process.platform !== 'win32') {
      await fs.chmod(dirs.secrets, 0o700).catch(() => undefined);
    }
  } catch (error) {
    throw new Error(
      tr(
        `Could not prepare the data directory ${dataDir}: ${error instanceof Error ? error.message : String(error)}`,
        `データフォルダー ${dataDir} を準備できませんでした: ${error instanceof Error ? error.message : String(error)}`,
      ),
    );
  }
  return dirs;
}

function canListen(port, host) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.once('error', () => resolve(false));
    server.listen({ port, host, exclusive: true }, () => {
      server.close(() => resolve(true));
    });
  });
}

function ephemeralPort(host) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen({ port: 0, host, exclusive: true }, () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

async function findFreePort(startPort, host, used) {
  for (let port = startPort; port <= Math.min(65535, startPort + 200); port += 1) {
    if (used.has(port)) continue;
    if (await canListen(port, host)) {
      used.add(port);
      return port;
    }
  }
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const port = await ephemeralPort(host);
    if (port && !used.has(port)) {
      used.add(port);
      return port;
    }
  }
  throw new Error(tr('Could not find a free port.', '空いているポートが見つかりませんでした。'));
}

function sandboxStatus() {
  if (process.platform !== 'linux') {
    return {
      available: false,
      message: tr(
        'bubblewrap requires Linux, so commands and terminals will report SANDBOX_UNAVAILABLE on this system. Chat, file editing, previews and checkpoints still work.',
        'bubblewrap は Linux 用のため、この環境ではコマンドとターミナルは SANDBOX_UNAVAILABLE になります。チャット・ファイル編集・プレビュー・チェックポイントは利用できます。',
      ),
    };
  }
  const bwrapPath = process.env.RUMECODE_BWRAP_PATH || '/usr/bin/bwrap';
  try {
    fsSync.accessSync(bwrapPath, fsSync.constants.X_OK);
    return { available: true, message: null };
  } catch {
    return {
      available: false,
      message: tr(
        `bubblewrap (${bwrapPath}) was not found. Install bubblewrap to enable commands and terminals; they will report SANDBOX_UNAVAILABLE until then.`,
        `bubblewrap（${bwrapPath}）が見つかりません。コマンドとターミナルを使うには bubblewrap をインストールしてください（それまで SANDBOX_UNAVAILABLE になります）。`,
      ),
    };
  }
}

function createLogStream(name, logsDir) {
  const file = path.join(logsDir, `${name}.log`);
  try {
    const stat = fsSync.statSync(file);
    if (stat.size > 5 * 1024 * 1024) {
      try {
        fsSync.renameSync(file, `${file}.1`);
      } catch {
        // Rotation is best effort.
      }
    }
  } catch {
    // No existing log file.
  }
  const stream = fsSync.createWriteStream(file, { flags: 'a' });
  stream.on('error', () => undefined);
  return stream;
}

function killEntry(entry, signal) {
  const child = entry.child;
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    try {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } catch {
      // Best effort.
    }
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      // The process may already be gone.
    }
  }
}

function stopAll(code) {
  if (shuttingDown) {
    process.exit(typeof code === 'number' ? code : 1);
    return;
  }
  shuttingDown = true;
  shutdownCode = typeof code === 'number' ? code : 0;
  for (const entry of children) killEntry(entry, 'SIGTERM');
  const remaining = children.filter((entry) => entry.child.exitCode === null);
  if (remaining.length === 0) {
    setTimeout(() => process.exit(shutdownCode), 30);
    return;
  }
  const forceTimer = setTimeout(() => {
    for (const entry of children) {
      if (entry.child.exitCode !== null) continue;
      if (process.platform === 'win32') {
        try {
          spawnSync('taskkill', ['/pid', String(entry.child.pid), '/T', '/F'], {
            stdio: 'ignore',
          });
        } catch {
          // Best effort.
        }
      } else {
        try {
          process.kill(-entry.child.pid, 'SIGKILL');
        } catch {
          try {
            entry.child.kill('SIGKILL');
          } catch {
            // Best effort.
          }
        }
      }
    }
    setTimeout(() => process.exit(shutdownCode), 400);
  }, 4000);
  let pending = remaining.length;
  for (const entry of remaining) {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      pending -= 1;
      if (pending === 0) {
        clearTimeout(forceTimer);
        process.exit(shutdownCode);
      }
    };
    entry.child.once('exit', finish);
    if (entry.child.exitCode !== null) finish();
  }
}

function restartAll() {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(
    tr(
      'Update installed. Restarting RumeCode…',
      'アップデートを適用しました。RumeCode を再起動しています…',
    ),
  );
  for (const entry of children) killEntry(entry, 'SIGTERM');
  const remaining = children.filter((entry) => entry.child.exitCode === null);
  let launched = false;
  const launch = () => {
    if (launched) return;
    launched = true;
    try {
      const child = spawn(process.execPath, process.argv.slice(1), {
        cwd: process.cwd(),
        env: process.env,
        stdio: 'inherit',
        windowsHide: true,
      });
      child.on('error', (error) => {
        console.error(
          tr(
            `Could not restart RumeCode: ${error.message}. Start it again with start.sh (Windows: start.cmd).`,
            `RumeCode を再起動できませんでした: ${error.message}。start.sh（Windows: start.cmd）で起動し直してください。`,
          ),
        );
        process.exit(1);
      });
      child.on('spawn', () => process.exit(0));
    } catch (error) {
      console.error(
        tr(
          `Could not restart RumeCode: ${error instanceof Error ? error.message : String(error)}`,
          `RumeCode を再起動できませんでした: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
      process.exit(1);
    }
  };
  if (remaining.length === 0) {
    launch();
    return;
  }
  let pending = remaining.length;
  const forceTimer = setTimeout(() => {
    for (const entry of remaining) {
      if (entry.child.exitCode !== null) continue;
      killEntry(entry, 'SIGKILL');
    }
    launch();
  }, 5000);
  for (const entry of remaining) {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      pending -= 1;
      if (pending === 0) {
        clearTimeout(forceTimer);
        launch();
      }
    };
    entry.child.once('exit', finish);
    if (entry.child.exitCode !== null) finish();
  }
}

function startService(name, cwd, args, env, logsDir) {
  console.log(tr(`[${name}] starting…`, `[${name}] 起動中…`));
  const isWindows = process.platform === 'win32';
  const child = spawn(process.execPath, args, {
    cwd,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: !isWindows,
    windowsHide: true,
  });
  const logStream = createLogStream(name, logsDir);
  logStream.write(`\n===== ${new Date().toISOString()} ${name} =====\n`);
  const entry = { name, child, logStream };
  children.push(entry);

  const emit = (line, isErr) => {
    const text = `[${name}] ${line}\n`;
    try {
      logStream.write(text);
    } catch {
      // Logging must not break the service.
    }
    if (isErr) process.stderr.write(text);
    else process.stdout.write(text);
  };
  const makeWriter = (isErr) => {
    let buffer = '';
    return {
      push(chunk) {
        buffer += chunk.toString('utf8');
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';
        for (const line of lines) emit(line, isErr);
      },
      flush() {
        if (buffer) {
          emit(buffer, isErr);
          buffer = '';
        }
      },
    };
  };
  const stdoutWriter = makeWriter(false);
  const stderrWriter = makeWriter(true);
  child.stdout.on('data', (chunk) => stdoutWriter.push(chunk));
  child.stderr.on('data', (chunk) => stderrWriter.push(chunk));
  child.on('error', (error) => {
    emit(`failed to start: ${error.message}`, true);
    if (!shuttingDown) stopAll(1);
  });
  child.on('exit', (code, signal) => {
    stdoutWriter.flush();
    stderrWriter.flush();
    try {
      logStream.end();
    } catch {
      // Best effort.
    }
    if (shuttingDown) return;
    if (entry.name === 'api' && code === 75 && dataDirForRestart) {
      const marker = path.join(dataDirForRestart, '.restart-requested');
      if (fsSync.existsSync(marker)) {
        try {
          fsSync.rmSync(marker);
        } catch {
          // The marker is removed again by the next restart if this fails.
        }
        restartAll();
        return;
      }
    }
    const reason = signal ? `signal ${signal}` : `exit code ${code}`;
    console.error(
      tr(
        `[${name}] stopped unexpectedly (${reason}). Stopping RumeCode.`,
        `[${name}] が予期せず終了しました（${reason}）。RumeCode を停止します。`,
      ),
    );
    stopAll(1);
  });
  return entry;
}

async function waitForHttp(url, timeoutMs, label) {
  const startedAt = Date.now();
  let lastError = null;
  while (Date.now() - startedAt < timeoutMs) {
    if (shuttingDown) throw new Error(`${label} stopped during startup.`);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (response.ok) return;
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await delay(300);
  }
  throw new Error(
    `Timed out waiting for ${label}: ${lastError instanceof Error ? lastError.message : 'no response'}`,
  );
}

async function waitForTcp(port, host, timeoutMs) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (shuttingDown) throw new Error('Web server stopped during startup.');
    const ok = await new Promise((resolve) => {
      const socket = net.connect({ port, host });
      socket.setTimeout(1000);
      socket.once('connect', () => {
        socket.destroy();
        resolve(true);
      });
      socket.once('timeout', () => {
        socket.destroy();
        resolve(false);
      });
      socket.once('error', () => {
        socket.destroy();
        resolve(false);
      });
    });
    if (ok) return;
    await delay(250);
  }
  throw new Error(`Timed out waiting for the Web server on port ${port}.`);
}

function openBrowser(url) {
  try {
    let child;
    if (process.platform === 'darwin') {
      child = spawn('open', [url], { stdio: 'ignore', detached: true });
    } else if (process.platform === 'win32') {
      child = spawn('cmd', ['/c', 'start', '', url], {
        stdio: 'ignore',
        detached: true,
        windowsHide: true,
      });
    } else {
      child = spawn('xdg-open', [url], { stdio: 'ignore', detached: true });
    }
    child.on('error', () => undefined);
    child.unref();
  } catch {
    // Opening the browser is optional.
  }
}

async function main() {
  const nodeParts = process.versions.node.split('.').map((part) => Number.parseInt(part, 10));
  if (nodeParts[0] < 22 || (nodeParts[0] === 22 && (nodeParts[1] ?? 0) < 12)) {
    console.error(
      tr(
        `Node.js 22.12 or newer is required (found ${process.versions.node}).`,
        `Node.js 22.12以上が必要です（現在 ${process.versions.node}）。`,
      ),
    );
    return 1;
  }

  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(
      tr(`Error: ${error instanceof Error ? error.message : String(error)}`, `エラー: ${error instanceof Error ? error.message : String(error)}`),
    );
    console.error(tr('Run with --help for usage.', '--help で使い方を表示します。'));
    return 2;
  }

  if (options.help) {
    console.log(helpText());
    return 0;
  }
  if (options.version) {
    console.log(
      `RumeCode ${currentVersion} (${layout.mode === 'packaged' ? 'portable' : layout.mode})`,
    );
    return 0;
  }
  if (options.checkUpdate || options.update) {
    return runUpdateCli({
      layout,
      repository,
      japanese: JAPANESE,
      assumeYes: options.yes,
      checkOnly: options.checkUpdate && !options.update,
      json: options.json,
    });
  }

  if (layout.mode === 'unknown') {
    console.error(
      tr(
        'Could not find the RumeCode application files. Run this launcher from the RumeCode folder.',
        'RumeCode のアプリケーションファイルが見つかりません。RumeCode のフォルダーから起動してください。',
      ),
    );
    return 1;
  }

  const appRoot = layout.appRoot;
  const dataDir = path.resolve(
    options.dataDir ?? process.env.RUMECODE_PORTABLE_DATA_DIR ?? layout.dataDir,
  );
  const dirs = await prepareDataDir(dataDir);
  dataDirForRestart = dataDir;
  try {
    fsSync.rmSync(path.join(dataDir, '.restart-requested'), { force: true });
  } catch {
    // Stale restart markers are harmless.
  }
  ensureDependencies(appRoot);
  ensureWebAssets(appRoot);

  const sandbox = sandboxStatus();
  const usedPorts = new Set();
  const envPortValue = process.env.RUMECODE_PORT ? Number(process.env.RUMECODE_PORT) : null;
  const explicitPort =
    options.port ??
    (Number.isInteger(envPortValue) && envPortValue > 0 ? envPortValue : null);
  let webPort;
  if (explicitPort !== null) {
    if (!Number.isInteger(explicitPort) || explicitPort < 1024 || explicitPort > 65535) {
      throw new Error(tr('The Web port must be between 1024 and 65535.', 'Webポートは1024〜65535の範囲で指定してください。'));
    }
    if (!(await canListen(explicitPort, options.host))) {
      throw new Error(
        tr(
          `Port ${explicitPort} is already in use. Stop the other program or choose another --port.`,
          `ポート ${explicitPort} は使用中です。他のプログラムを停止するか別の --port を指定してください。`,
        ),
      );
    }
    usedPorts.add(explicitPort);
    webPort = explicitPort;
  } else {
    webPort = await findFreePort(18080, options.host, usedPorts);
  }
  const apiPort = await findFreePort(18081, '127.0.0.1', usedPorts);
  const runnerPort = await findFreePort(18082, '127.0.0.1', usedPorts);

  const bindAll = options.host === '0.0.0.0' || options.host === '::';
  const openHost = bindAll ? '127.0.0.1' : options.host;
  const publicUrl = `http://${openHost}:${webPort}`;
  const webOrigin = publicUrl;

  const tokenPath = path.join(dataDir, 'runner-token');
  const dbPath = path.join(dataDir, 'rumecode.db');
  const keyPath = path.join(dirs.secrets, 'master.key');
  const baseEnv = { ...process.env };
  const apiEnv = {
    ...baseEnv,
    NODE_ENV: 'production',
    RUMECODE_API_PORT: String(apiPort),
    RUMECODE_API_HOST: '127.0.0.1',
    RUMECODE_DATA_DIR: dataDir,
    RUMECODE_DB_PATH: dbPath,
    RUMECODE_MASTER_KEY_PATH: keyPath,
    RUMECODE_RUNNER_TOKEN_PATH: tokenPath,
    RUMECODE_RUNNER_URL: `http://127.0.0.1:${runnerPort}`,
    RUMECODE_WEB_ORIGIN: webOrigin,
    RUMECODE_COOKIE_SECURE: baseEnv.RUMECODE_COOKIE_SECURE ?? 'false',
    RUMECODE_TRUST_PROXY: baseEnv.RUMECODE_TRUST_PROXY ?? 'false',
    RUMECODE_SESSION_DAYS: baseEnv.RUMECODE_SESSION_DAYS ?? '30',
    RUMECODE_UPLOAD_DIR: dirs.uploads,
    RUMECODE_UPDATE_REPOSITORY: repository,
    RUMECODE_INSTALL_MODE: layout.mode === 'packaged' ? 'portable' : 'source',
    ...(layout.mode === 'packaged'
      ? { RUMECODE_PORTABLE_ROOT: layout.portableRoot }
      : {}),
  };
  const runnerEnv = {
    ...baseEnv,
    NODE_ENV: 'production',
    RUMECODE_RUNNER_PORT: String(runnerPort),
    RUMECODE_RUNNER_HOST: '127.0.0.1',
    RUMECODE_DATA_DIR: dataDir,
    RUMECODE_WORKSPACE_ROOT: dirs.workspaces,
    RUMECODE_RUNNER_SECRET_FILE: tokenPath,
  };
  const hasWebBuild = fsSync.existsSync(
    path.join(appRoot, 'apps', 'web', '.next', 'BUILD_ID'),
  );
  const webProduction = options.production || (!options.dev && hasWebBuild);
  const webEnv = {
    ...baseEnv,
    NODE_ENV: webProduction ? 'production' : 'development',
    RUMECODE_WEB_PORT: String(webPort),
    HOSTNAME: options.host,
    RUMECODE_API_INTERNAL_URL: `http://127.0.0.1:${apiPort}`,
  };

  process.on('SIGINT', () => stopAll(0));
  process.on('SIGTERM', () => stopAll(0));
  if (process.platform !== 'win32') {
    process.on('SIGHUP', () => stopAll(0));
  }

  startService(
    'api',
    path.join(appRoot, 'apps', 'api'),
    ['--import', 'tsx', 'src/server.ts'],
    apiEnv,
    dirs.logs,
  );
  await waitForHttp(`http://127.0.0.1:${apiPort}/health`, 45_000, 'API');
  startService(
    'runner',
    path.join(appRoot, 'apps', 'runner'),
    ['--import', 'tsx', 'src/server.ts'],
    runnerEnv,
    dirs.logs,
  );
  startService(
    'web',
    path.join(appRoot, 'apps', 'web'),
    ['server.mjs'],
    webEnv,
    dirs.logs,
  );
  await waitForTcp(webPort, openHost, 90_000);

  console.log('');
  console.log(
    tr(
      `RumeCode ${currentVersion} is running (${layout.mode === 'packaged' ? 'portable' : 'source'}).`,
      `RumeCode ${currentVersion} を起動しました（${layout.mode === 'packaged' ? 'ポータブル' : 'ソース'}）。`,
    ),
  );
  console.log(`  ${tr('URL', 'URL')}:      ${publicUrl}`);
  console.log(`  ${tr('Data', 'データ')}:     ${dataDir}`);
  console.log(`  ${tr('Logs', 'ログ')}:     ${dirs.logs}`);
  console.log(
    `  ${tr('Web mode', 'Webモード')}: ${webProduction ? 'production' : 'development'}`,
  );
  if (bindAll) {
    console.log(
      `  ${tr('Listening on', '待ち受け')}: ${options.host}:${webPort} (${tr('network access enabled', 'ネットワークからアクセス可能')})`,
    );
  }
  if (sandbox.available) {
    console.log(
      `  ${tr('Sandbox', 'サンドボックス')}: ${tr('bubblewrap found (verified by the runner at startup)', 'bubblewrap を検出（ランナー起動時に検証）')}`,
    );
  } else {
    console.log(`  ${tr('Sandbox', 'サンドボックス')}: ${tr('unavailable', '利用不可')}`);
    console.log(`    ${sandbox.message}`);
  }
  console.log(tr('Press Ctrl+C to stop.', 'Ctrl+C で停止します。'));
  console.log('');

  if (options.open) openBrowser(publicUrl);

  if (
    options.updateCheck &&
    process.env.RUMECODE_PORTABLE_DISABLE_UPDATE_CHECK !== '1'
  ) {
    void checkForUpdates({
      repository,
      currentVersion,
      cacheFile: path.join(dataDir, 'update-check.json'),
      force: false,
      timeoutMs: 4000,
    })
      .then((result) => {
        const notice = formatUpdateNotice(result, {
          packaged: layout.mode === 'packaged',
          japanese: JAPANESE,
        });
        if (notice) console.log(`[update] ${notice}`);
      })
      .catch(() => undefined);
  }
  return undefined;
}

main()
  .then((code) => {
    if (typeof code === 'number') process.exitCode = code;
  })
  .catch((error) => {
    if (shuttingDown) return;
    console.error(
      tr(
        `RumeCode portable failed: ${error instanceof Error ? error.message : String(error)}`,
        `RumeCode ポータブル版の起動に失敗しました: ${error instanceof Error ? error.message : String(error)}`,
      ),
    );
    if (children.length > 0) {
      stopAll(1);
    } else {
      process.exitCode = 1;
    }
  });
