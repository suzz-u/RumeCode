import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

export const BWRAP_PATH = process.env.RUMECODE_BWRAP_PATH || '/usr/bin/bwrap';

function commandEnvironmentForCheck(): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH ?? '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
    HOME: '/tmp',
    LANG: 'C.UTF-8',
  };
}

export function sandboxRootExists(): boolean {
  try {
    fs.accessSync(BWRAP_PATH, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function buildSandboxArgs(input: {
  projectRoot: string;
  cwdRelative: string;
  command: string[];
  secretPaths?: string[];
  workspaceRoot?: string;
  newSession?: boolean;
}): string[] {
  const safeCwd = input.cwdRelative
    ? path.posix.join('/workspace', input.cwdRelative.split(path.sep).join('/'))
    : '/workspace';
  const args: string[] = [
    '--die-with-parent',
    ...(input.newSession === false ? [] : ['--new-session']),
    '--unshare-user',
    '--unshare-pid',
    '--unshare-ipc',
    '--unshare-uts',
    '--ro-bind',
    '/',
    '/',
    '--dev',
    '/dev',
    '--proc',
    '/proc',
    '--tmpfs',
    '/tmp',
  ];

  if (fs.existsSync('/runner-secret')) args.push('--tmpfs', '/runner-secret');
  if (fs.existsSync('/secrets')) args.push('--tmpfs', '/secrets');

  // Hide the runner token file when it lives outside the masked secret directory.
  for (const secretPath of input.secretPaths ?? []) {
    const absolute = path.resolve(secretPath);
    if (!path.isAbsolute(absolute)) continue;
    if (absolute.startsWith('/runner-secret/')) continue;
    if (fs.existsSync(absolute)) args.push('--ro-bind', '/dev/null', absolute);
  }

  const projectRoot = path.resolve(input.projectRoot);
  args.push('--dir', '/workspace');
  args.push('--bind', projectRoot, '/workspace');
  args.push('--chdir', safeCwd);
  args.push(...input.command);
  return args;
}

export function checkSandboxAvailability(): { available: boolean; message: string | null } {
  if (!sandboxRootExists()) {
    return { available: false, message: `bubblewrap was not found at ${BWRAP_PATH}` };
  }
  const result = spawnSync(
    BWRAP_PATH,
    [
      '--die-with-parent',
      '--unshare-user',
      '--unshare-pid',
      '--unshare-ipc',
      '--unshare-uts',
      '--ro-bind',
      '/',
      '/',
      '--dev',
      '/dev',
      '--proc',
      '/proc',
      '--tmpfs',
      '/tmp',
      '/bin/true',
    ],
    {
      timeout: 10_000,
      env: commandEnvironmentForCheck(),
      encoding: 'utf8',
    },
  );
  if (result.error) {
    return { available: false, message: `bubblewrap check failed: ${result.error.message}` };
  }
  if (result.status !== 0) {
    const message = (result.stderr || result.stdout || `exit code ${result.status}`).trim();
    return { available: false, message: `bubblewrap check failed: ${message.slice(0, 500)}` };
  }
  return { available: true, message: null };
}
