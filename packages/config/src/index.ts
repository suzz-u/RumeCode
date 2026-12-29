import path from 'node:path';
import { APP_REPOSITORY_URL, DEFAULT_PORTS } from '@rumecode/shared';

function readBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
}

function readPositiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function readNonEmpty(value: string | undefined, fallback: string): string {
  return value && value.trim() ? value.trim() : fallback;
}

export interface ApiConfig {
  nodeEnv: 'development' | 'production' | 'test';
  port: number;
  host: string;
  logLevel: string;
  dbPath: string;
  masterKeyPath: string;
  runnerTokenPath: string;
  runnerUrl: string;
  webOrigin: string;
  cookieSecure: boolean;
  trustProxy: boolean;
  sessionDays: number;
  uploadDir: string;
  updateRepository: string;
  installMode: 'portable' | 'docker' | 'source';
  portableRoot: string | null;
}

export interface RunnerConfig {
  nodeEnv: 'development' | 'production' | 'test';
  port: number;
  host: string;
  logLevel: string;
  workspaceRoot: string;
  tokenFile: string;
  terminalShell: string;
  maxTerminalSessions: number;
}

function installMode(): 'portable' | 'docker' | 'source' {
  const value = (process.env.RUMECODE_INSTALL_MODE ?? '').trim().toLowerCase();
  if (value === 'portable' || value === 'docker' || value === 'source') return value;
  return process.env.RUMECODE_PORTABLE_ROOT ? 'portable' : 'source';
}

function nodeEnv(): 'development' | 'production' | 'test' {
  const value = process.env.NODE_ENV;
  if (value === 'production' || value === 'test') return value;
  return 'development';
}

export function loadApiConfig(): ApiConfig {
  const dataDir = readNonEmpty(process.env.RUMECODE_DATA_DIR, path.resolve(process.cwd(), 'data'));
  return {
    nodeEnv: nodeEnv(),
    port: readPositiveInt(process.env.RUMECODE_API_PORT, DEFAULT_PORTS.api),
    host: readNonEmpty(process.env.RUMECODE_API_HOST, '0.0.0.0'),
    logLevel: readNonEmpty(process.env.RUMECODE_LOG_LEVEL, 'info'),
    dbPath: readNonEmpty(process.env.RUMECODE_DB_PATH, path.join(dataDir, 'rumecode.db')),
    masterKeyPath: readNonEmpty(
      process.env.RUMECODE_MASTER_KEY_PATH,
      path.join(dataDir, 'secrets', 'master.key'),
    ),
    runnerTokenPath: readNonEmpty(
      process.env.RUMECODE_RUNNER_TOKEN_PATH,
      path.join(dataDir, 'runner-token'),
    ),
    runnerUrl: readNonEmpty(process.env.RUMECODE_RUNNER_URL, `http://127.0.0.1:${DEFAULT_PORTS.runner}`),
    webOrigin: readNonEmpty(process.env.RUMECODE_WEB_ORIGIN, `http://localhost:${DEFAULT_PORTS.web}`),
    cookieSecure: readBoolean(process.env.RUMECODE_COOKIE_SECURE, false),
    trustProxy: readBoolean(process.env.RUMECODE_TRUST_PROXY, false),
    sessionDays: readPositiveInt(process.env.RUMECODE_SESSION_DAYS, 30),
    uploadDir: readNonEmpty(process.env.RUMECODE_UPLOAD_DIR, path.join(dataDir, 'uploads')),
    updateRepository: readNonEmpty(
      process.env.RUMECODE_UPDATE_REPOSITORY,
      APP_REPOSITORY_URL.replace(/^https?:\/\/github\.com\//i, '').replace(/\/+$/, ''),
    ),
    installMode: installMode(),
    portableRoot: process.env.RUMECODE_PORTABLE_ROOT
      ? path.resolve(process.env.RUMECODE_PORTABLE_ROOT)
      : null,
  };
}

export function loadRunnerConfig(): RunnerConfig {
  const dataDir = readNonEmpty(process.env.RUMECODE_DATA_DIR, path.resolve(process.cwd(), 'data'));
  return {
    nodeEnv: nodeEnv(),
    port: readPositiveInt(process.env.RUMECODE_RUNNER_PORT, DEFAULT_PORTS.runner),
    host: readNonEmpty(process.env.RUMECODE_RUNNER_HOST, '0.0.0.0'),
    logLevel: readNonEmpty(process.env.RUMECODE_LOG_LEVEL, 'info'),
    workspaceRoot: readNonEmpty(
      process.env.RUMECODE_WORKSPACE_ROOT,
      path.join(dataDir, 'workspaces'),
    ),
    tokenFile: readNonEmpty(
      process.env.RUMECODE_RUNNER_SECRET_FILE ?? process.env.RUMECODE_RUNNER_TOKEN_PATH,
      path.join(dataDir, 'runner-token'),
    ),
    terminalShell: readNonEmpty(process.env.RUMECODE_TERMINAL_SHELL, '/bin/bash'),
    maxTerminalSessions: readPositiveInt(process.env.RUMECODE_MAX_TERMINAL_SESSIONS, 6),
  };
}

export function loadWebConfig(): { port: number; hostname: string; apiInternalUrl: string } {
  return {
    port: readPositiveInt(process.env.RUMECODE_WEB_PORT, DEFAULT_PORTS.web),
    hostname: readNonEmpty(process.env.HOSTNAME, '0.0.0.0'),
    apiInternalUrl: readNonEmpty(
      process.env.RUMECODE_API_INTERNAL_URL,
      `http://127.0.0.1:${DEFAULT_PORTS.api}`,
    ),
  };
}
