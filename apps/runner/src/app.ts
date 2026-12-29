import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import websocket from '@fastify/websocket';
import type { WebSocket } from 'ws';
import { RUNNER_HEADER } from '@rumecode/shared';
import { PathEscapeError, constantTimeEqual, redactSecrets } from '@rumecode/security';
import type { RunnerConfig } from '@rumecode/config';
import { RunnerError, runnerErrorFromUnknown } from './errors';
import {
  createProjectDirectory,
  deleteProjectDirectory,
  validateProjectId,
} from './workspace';
import {
  getFileInfo,
  listDirectory,
  readFile,
  readMultipleFiles,
  readRawFile,
} from './file-read';
import {
  copyPath,
  createDirectory,
  deletePath,
  editFile,
  movePath,
  writeBinaryFile,
  writeFile,
} from './file-write';
import { applyPatchOperation } from './patch';
import { previewReplaceContent, replaceContent, searchContent, searchFiles } from './search';
import { inspectDependencies } from './dependencies';
import { detectProjectCommand, type DetectedCommandKind } from './dev';
import { CommandManager } from './commands';
import { TerminalManager } from './terminal';
import {
  createCheckpointSnapshot,
  previewCheckpoint,
  restoreCheckpoint,
} from './checkpoints';
import {
  gitAdd,
  gitBranch,
  gitClone,
  gitCommit,
  gitCommitFiles,
  gitDiff,
  gitInit,
  gitLog,
  gitPull,
  gitPush,
  gitReadCommitFile,
  gitShow,
  gitStatus,
  gitUnstage,
} from './git';
import { exportProjectZip, importProjectZip } from './zip';
import type { FileMode } from './file-types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireProjectId(request: FastifyRequest): string {
  const params = request.params as { projectId?: unknown } | undefined;
  if (!params || typeof params.projectId !== 'string' || !params.projectId) {
    throw new RunnerError(400, 'INVALID_PROJECT_ID', 'Project ID is required');
  }
  return validateProjectId(params.projectId);
}

function query(request: FastifyRequest): Record<string, unknown> {
  return isRecord(request.query) ? request.query : {};
}

function queryString(request: FastifyRequest, key: string): string | undefined {
  const value = query(request)[key];
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  return undefined;
}

function queryNumber(request: FastifyRequest, key: string): number | undefined {
  const value = queryString(request, key);
  if (value === undefined || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function queryBoolean(request: FastifyRequest, key: string): boolean {
  const value = queryString(request, key);
  return value === '1' || value === 'true' || value === 'yes';
}

function queryMode(request: FastifyRequest, fallback: FileMode = 'user'): FileMode {
  return queryString(request, 'mode') === 'ai' ? 'ai' : fallback;
}

function body(request: FastifyRequest): Record<string, unknown> {
  if (!isRecord(request.body)) {
    throw new RunnerError(400, 'INVALID_BODY', 'A JSON object body is required.');
  }
  return request.body;
}

function requiredString(object: Record<string, unknown>, key: string, maxLength = 200_000): string {
  const value = object[key];
  if (typeof value !== 'string' || !value) {
    throw new RunnerError(400, 'INVALID_INPUT', `${key} is required`);
  }
  if (value.length > maxLength) {
    throw new RunnerError(400, 'INVALID_INPUT', `${key} is too long`);
  }
  return value;
}

function optionalString(
  object: Record<string, unknown>,
  key: string,
  maxLength = 200_000,
): string | undefined {
  const value = object[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') {
    throw new RunnerError(400, 'INVALID_INPUT', `${key} must be a string`);
  }
  if (value.length > maxLength) {
    throw new RunnerError(400, 'INVALID_INPUT', `${key} is too long`);
  }
  return value;
}

function optionalBoolean(object: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const value = object[key];
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'boolean') {
    throw new RunnerError(400, 'INVALID_INPUT', `${key} must be a boolean`);
  }
  return value;
}

function optionalNumber(object: Record<string, unknown>, key: string): number | undefined {
  const value = object[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RunnerError(400, 'INVALID_INPUT', `${key} must be a number`);
  }
  return value;
}

function bodyMode(object: Record<string, unknown>, fallback: FileMode = 'user'): FileMode {
  const value = object.mode;
  if (value === undefined) return fallback;
  return value === 'ai' ? 'ai' : 'user';
}

function bodyCheckpointId(object: Record<string, unknown>): string | null {
  const value = object.checkpointId;
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') {
    throw new RunnerError(400, 'INVALID_INPUT', 'checkpointId must be a string');
  }
  return value;
}

function sendSocketError(socket: WebSocket, code: string, message: string): void {
  if (socket.readyState !== 1) return;
  try {
    socket.send(JSON.stringify({ type: 'error', code, message }));
  } catch {
    // Ignore a socket that closed during the error response.
  }
  try {
    socket.close(1011, 'Terminal error');
  } catch {
    // Ignore close errors.
  }
}

export interface BuildRunnerOptions {
  config: RunnerConfig;
  token: string;
  sandboxAvailable: boolean;
  sandboxMessage: string | null;
}

export async function buildRunnerApp(options: BuildRunnerOptions): Promise<FastifyInstance> {
  const { config, token, sandboxAvailable, sandboxMessage } = options;
  const app = Fastify({
    logger: {
      level: config.logLevel,
      redact: [
        'req.headers.authorization',
        'req.headers.cookie',
        `req.headers["${RUNNER_HEADER}"]`,
      ],
    },
    bodyLimit: 2 * 1024 * 1024,
    trustProxy: false,
  });

  const commands = new CommandManager(config.workspaceRoot, config.tokenFile, sandboxAvailable);
  const terminals = new TerminalManager(
    config.workspaceRoot,
    config.tokenFile,
    config.terminalShell,
    config.maxTerminalSessions,
    sandboxAvailable,
  );

  await app.register(websocket, {
    options: { maxPayload: 256 * 1024 },
  });

  app.addContentTypeParser(
    'application/zip',
    { parseAs: 'buffer' },
    (_request, payload, done) => {
      done(null, payload);
    },
  );
  app.addContentTypeParser(
    'application/octet-stream',
    { parseAs: 'buffer' },
    (_request, payload, done) => {
      done(null, payload);
    },
  );

  app.addHook('onRequest', async (request, reply) => {
    const pathname = request.routeOptions.url ?? request.url.split('?')[0] ?? '';
    if (pathname === '/health') return;
    const header = request.headers[RUNNER_HEADER];
    const provided = Array.isArray(header) ? header[0] : header;
    if (!provided || !constantTimeEqual(provided, token)) {
      return reply.code(401).send({
        error: { code: 'UNAUTHORIZED', message: 'Runner authentication failed.' },
      });
    }
  });

  app.addHook('onClose', async () => {
    terminals.disposeAll();
    await commands.stopAll();
  });

  app.setNotFoundHandler((_request, reply) => {
    void reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Route not found.' } });
  });

  app.setErrorHandler((error, request, reply) => {
    let status = 500;
    let code = 'RUNNER_ERROR';
    let message = 'The runner could not complete the request.';
    if (error instanceof RunnerError) {
      status = error.statusCode;
      code = error.code;
      message = error.message;
    } else if (error instanceof PathEscapeError) {
      status = 400;
      code = 'PATH_ESCAPE';
      message = error.message;
    } else {
      const fastifyError = error as { statusCode?: number; message?: string };
      if (typeof fastifyError.statusCode === 'number' && fastifyError.statusCode >= 400) {
        status = fastifyError.statusCode;
        code = status === 413 ? 'REQUEST_TOO_LARGE' : 'BAD_REQUEST';
        message = fastifyError.message ?? message;
      }
      const normalized = runnerErrorFromUnknown(error);
      if (status === 500) message = normalized.message;
    }
    const safeMessage = redactSecrets(message, [token]).slice(0, 4000);
    if (status >= 500) {
      app.log.error({ code, path: request.routeOptions.url ?? request.url }, 'runner request failed');
    }
    void reply.code(status).send({ error: { code, message: safeMessage } });
  });

  app.get('/health', async () => ({
    status: 'ok',
    service: 'rumecode-runner',
    sandbox: sandboxAvailable,
    sandboxMessage: sandboxAvailable ? null : sandboxMessage,
  }));

  app.post('/projects', async (request) => {
    const input = body(request);
    const projectId = validateProjectId(requiredString(input, 'projectId', 100));
    await createProjectDirectory(config.workspaceRoot, projectId);
    return { ok: true, projectId };
  });

  app.delete('/projects/:projectId', async (request) => {
    const projectId = requireProjectId(request);
    await deleteProjectDirectory(config.workspaceRoot, projectId);
    return { ok: true };
  });

  app.post('/projects/:projectId/clone', async (request) => {
    const projectId = requireProjectId(request);
    const input = body(request);
    const url = requiredString(input, 'url', 2048);
    return gitClone(config.workspaceRoot, projectId, { url });
  });

  app.post(
    '/projects/:projectId/import-zip',
    { bodyLimit: 60 * 1024 * 1024 },
    async (request) => {
      const projectId = requireProjectId(request);
      if (!Buffer.isBuffer(request.body)) {
        throw new RunnerError(400, 'INVALID_ZIP', 'A ZIP body is required.');
      }
      return importProjectZip(config.workspaceRoot, projectId, request.body);
    },
  );

  app.get('/projects/:projectId/export-zip', async (request, reply) => {
    const projectId = requireProjectId(request);
    const result = await exportProjectZip(config.workspaceRoot, projectId);
    await reply
      .header('content-type', 'application/zip')
      .header('content-disposition', 'attachment; filename="project.zip"')
      .header('cache-control', 'no-store')
      .send(result.buffer);
  });

  app.get('/projects/:projectId/tree', async (request) => {
    const projectId = requireProjectId(request);
    return listDirectory(config.workspaceRoot, projectId, {
      path: queryString(request, 'path') ?? '',
      depth: queryNumber(request, 'depth'),
      mode: queryMode(request),
      showIgnored: queryBoolean(request, 'showIgnored'),
    });
  });

  app.get('/projects/:projectId/file', async (request) => {
    const projectId = requireProjectId(request);
    const pathValue = queryString(request, 'path');
    if (!pathValue) throw new RunnerError(400, 'INVALID_INPUT', 'path is required.');
    return readFile(config.workspaceRoot, projectId, {
      path: pathValue,
      mode: queryMode(request),
      startLine: queryNumber(request, 'startLine'),
      lineCount: queryNumber(request, 'lineCount'),
    });
  });

  app.get('/projects/:projectId/raw-file', async (request, reply) => {
    const projectId = requireProjectId(request);
    const pathValue = queryString(request, 'path');
    if (!pathValue) throw new RunnerError(400, 'INVALID_INPUT', 'path is required.');
    const result = await readRawFile(config.workspaceRoot, projectId, { path: pathValue });
    await reply
      .header('content-type', 'application/octet-stream')
      .header('cache-control', 'no-store')
      .send(result.data);
  });

  app.get('/projects/:projectId/file-info', async (request) => {
    const projectId = requireProjectId(request);
    const pathValue = queryString(request, 'path');
    if (pathValue === undefined) throw new RunnerError(400, 'INVALID_INPUT', 'path is required.');
    return getFileInfo(config.workspaceRoot, projectId, {
      path: pathValue,
      mode: queryMode(request),
    });
  });

  app.post('/projects/:projectId/files/read-multiple', async (request) => {
    const projectId = requireProjectId(request);
    const input = body(request);
    const paths = input.paths;
    if (!Array.isArray(paths) || !paths.every((item) => typeof item === 'string')) {
      throw new RunnerError(400, 'INVALID_INPUT', 'paths must be an array of strings.');
    }
    return readMultipleFiles(config.workspaceRoot, projectId, {
      paths: paths.slice(0, 20),
      mode: bodyMode(input),
    });
  });

  app.put('/projects/:projectId/file', async (request) => {
    const projectId = requireProjectId(request);
    const input = body(request);
    return writeFile(config.workspaceRoot, projectId, {
      path: requiredString(input, 'path', 1000),
      content: requiredString(input, 'content', 1_500_000),
      mode: bodyMode(input),
      overwrite: optionalBoolean(input, 'overwrite', true),
      checkpointId: bodyCheckpointId(input),
    });
  });

  app.post('/projects/:projectId/file/edit', async (request) => {
    const projectId = requireProjectId(request);
    const input = body(request);
    return editFile(config.workspaceRoot, projectId, {
      path: requiredString(input, 'path', 1000),
      oldString: requiredString(input, 'oldString', 500_000),
      newString: optionalString(input, 'newString', 500_000) ?? '',
      replaceAll: optionalBoolean(input, 'replaceAll', false),
      mode: bodyMode(input),
      checkpointId: bodyCheckpointId(input),
    });
  });

  app.post('/projects/:projectId/file/delete', async (request) => {
    const projectId = requireProjectId(request);
    const input = body(request);
    return deletePath(config.workspaceRoot, projectId, {
      path: requiredString(input, 'path', 1000),
      recursive: optionalBoolean(input, 'recursive', false),
      mode: bodyMode(input),
      checkpointId: bodyCheckpointId(input),
    });
  });

  app.post('/projects/:projectId/file/move', async (request) => {
    const projectId = requireProjectId(request);
    const input = body(request);
    return movePath(config.workspaceRoot, projectId, {
      from: requiredString(input, 'from', 1000),
      to: requiredString(input, 'to', 1000),
      mode: bodyMode(input),
      checkpointId: bodyCheckpointId(input),
    });
  });

  app.post('/projects/:projectId/file/copy', async (request) => {
    const projectId = requireProjectId(request);
    const input = body(request);
    return copyPath(config.workspaceRoot, projectId, {
      source: requiredString(input, 'source', 1000),
      destination: requiredString(input, 'destination', 1000),
      mode: bodyMode(input),
      checkpointId: bodyCheckpointId(input),
    });
  });

  app.post('/projects/:projectId/file/mkdir', async (request) => {
    const projectId = requireProjectId(request);
    const input = body(request);
    return createDirectory(config.workspaceRoot, projectId, {
      path: requiredString(input, 'path', 1000),
      mode: bodyMode(input),
      checkpointId: bodyCheckpointId(input),
    });
  });

  app.post('/projects/:projectId/file/apply-patch', async (request) => {
    const projectId = requireProjectId(request);
    const input = body(request);
    return applyPatchOperation(config.workspaceRoot, projectId, {
      patch: requiredString(input, 'patch', 700_000),
      mode: bodyMode(input),
      checkpointId: bodyCheckpointId(input),
    });
  });

  app.post(
    '/projects/:projectId/file/upload',
    { bodyLimit: 60 * 1024 * 1024 },
    async (request) => {
      const projectId = requireProjectId(request);
      const pathValue = queryString(request, 'path');
      if (!pathValue) throw new RunnerError(400, 'INVALID_INPUT', 'path is required.');
      if (!Buffer.isBuffer(request.body)) {
        throw new RunnerError(400, 'INVALID_UPLOAD', 'A binary upload body is required.');
      }
      return writeBinaryFile(config.workspaceRoot, projectId, {
        path: pathValue,
        data: request.body,
        mode: 'user',
        overwrite: true,
      });
    },
  );

  app.post('/projects/:projectId/search-files', async (request) => {
    const projectId = requireProjectId(request);
    const input = body(request);
    return searchFiles(config.workspaceRoot, projectId, {
      pattern: requiredString(input, 'pattern', 500),
      path: optionalString(input, 'path', 1000),
      mode: bodyMode(input),
      maxResults: optionalNumber(input, 'maxResults'),
    });
  });

  app.post('/projects/:projectId/search-content', async (request) => {
    const projectId = requireProjectId(request);
    const input = body(request);
    return searchContent(config.workspaceRoot, projectId, {
      pattern: requiredString(input, 'pattern', 500),
      path: optionalString(input, 'path', 1000),
      regex: optionalBoolean(input, 'regex', false),
      caseSensitive: optionalBoolean(input, 'caseSensitive', false),
      mode: bodyMode(input),
      maxResults: optionalNumber(input, 'maxResults'),
    });
  });

  app.post('/projects/:projectId/search-replace/preview', async (request) => {
    const projectId = requireProjectId(request);
    const input = body(request);
    return previewReplaceContent(config.workspaceRoot, projectId, {
      pattern: requiredString(input, 'pattern', 500),
      replacement: optionalString(input, 'replacement', 5000) ?? '',
      path: optionalString(input, 'path', 1000),
      regex: optionalBoolean(input, 'regex', false),
      caseSensitive: optionalBoolean(input, 'caseSensitive', false),
      mode: bodyMode(input),
    });
  });

  app.post('/projects/:projectId/search-replace', async (request) => {
    const projectId = requireProjectId(request);
    const input = body(request);
    return replaceContent(config.workspaceRoot, projectId, {
      pattern: requiredString(input, 'pattern', 500),
      replacement: optionalString(input, 'replacement', 5000) ?? '',
      path: optionalString(input, 'path', 1000),
      regex: optionalBoolean(input, 'regex', false),
      caseSensitive: optionalBoolean(input, 'caseSensitive', false),
      mode: bodyMode(input),
    });
  });

  app.get('/projects/:projectId/dependencies', async (request) => {
    const projectId = requireProjectId(request);
    return inspectDependencies(config.workspaceRoot, projectId, queryMode(request));
  });

  app.get('/projects/:projectId/detect-command', async (request) => {
    const projectId = requireProjectId(request);
    const kind = queryString(request, 'kind');
    const valid: DetectedCommandKind[] = ['test', 'build', 'lint', 'diagnostics'];
    if (!kind || !(valid as string[]).includes(kind)) {
      throw new RunnerError(400, 'INVALID_KIND', 'kind must be test, build, lint, or diagnostics.');
    }
    return detectProjectCommand(config.workspaceRoot, projectId, kind as DetectedCommandKind);
  });

  app.post('/projects/:projectId/commands/execute', async (request, reply) => {
    const projectId = requireProjectId(request);
    const input = body(request);
    const controller = new AbortController();
    const abortOnDisconnect = () => {
      if (!reply.raw.writableEnded) controller.abort();
    };
    reply.raw.on('close', abortOnDisconnect);
    try {
      return await commands.execute(
        projectId,
        {
          command: requiredString(input, 'command', 20_000),
          cwd: optionalString(input, 'cwd', 1000),
          timeoutMs: optionalNumber(input, 'timeoutMs'),
          background: optionalBoolean(input, 'background', false),
        },
        controller.signal,
      );
    } finally {
      reply.raw.off('close', abortOnDisconnect);
    }
  });

  app.get('/projects/:projectId/commands/:commandId/output', async (request) => {
    const projectId = requireProjectId(request);
    const commandId = (request.params as { commandId?: string }).commandId;
    if (!commandId) throw new RunnerError(400, 'INVALID_INPUT', 'commandId is required.');
    return commands.getOutput(projectId, commandId, queryNumber(request, 'tailLines'));
  });

  app.get('/projects/:projectId/commands/:commandId/exit-code', async (request) => {
    const projectId = requireProjectId(request);
    const commandId = (request.params as { commandId?: string }).commandId;
    if (!commandId) throw new RunnerError(400, 'INVALID_INPUT', 'commandId is required.');
    return commands.getExitCode(projectId, commandId);
  });

  app.post('/projects/:projectId/commands/:commandId/stop', async (request) => {
    const projectId = requireProjectId(request);
    const commandId = (request.params as { commandId?: string }).commandId;
    if (!commandId) throw new RunnerError(400, 'INVALID_INPUT', 'commandId is required.');
    return commands.stop(projectId, commandId);
  });

  app.get('/projects/:projectId/processes', async (request) => {
    const projectId = requireProjectId(request);
    return { processes: commands.list(projectId) };
  });

  app.get('/projects/:projectId/git/status', async (request) => {
    const projectId = requireProjectId(request);
    return gitStatus(config.workspaceRoot, projectId);
  });

  app.get('/projects/:projectId/git/diff', async (request) => {
    const projectId = requireProjectId(request);
    return gitDiff(config.workspaceRoot, projectId, {
      path: queryString(request, 'path'),
      staged: queryBoolean(request, 'staged'),
    });
  });

  app.get('/projects/:projectId/git/log', async (request) => {
    const projectId = requireProjectId(request);
    return gitLog(config.workspaceRoot, projectId, {
      limit: queryNumber(request, 'limit'),
      path: queryString(request, 'path'),
    });
  });

  app.get('/projects/:projectId/git/show', async (request) => {
    const projectId = requireProjectId(request);
    return gitShow(config.workspaceRoot, projectId, { ref: queryString(request, 'ref') });
  });

  app.get('/projects/:projectId/git/commit-files', async (request) => {
    const projectId = requireProjectId(request);
    return gitCommitFiles(config.workspaceRoot, projectId, { ref: queryString(request, 'ref') });
  });

  app.get('/projects/:projectId/git/commit-file', async (request) => {
    const projectId = requireProjectId(request);
    const filePath = queryString(request, 'path');
    if (!filePath) throw new RunnerError(400, 'INVALID_PATH', 'A file path is required.');
    return gitReadCommitFile(config.workspaceRoot, projectId, {
      ref: queryString(request, 'ref'),
      path: filePath,
    });
  });

  app.post('/projects/:projectId/git/init', async (request) => {
    const projectId = requireProjectId(request);
    return gitInit(config.workspaceRoot, projectId);
  });

  app.post('/projects/:projectId/git/add', async (request) => {
    const projectId = requireProjectId(request);
    const input = body(request);
    if (!Array.isArray(input.paths) || !input.paths.every((item) => typeof item === 'string')) {
      throw new RunnerError(400, 'INVALID_INPUT', 'paths must be an array of strings.');
    }
    return gitAdd(config.workspaceRoot, projectId, { paths: input.paths });
  });

  app.post('/projects/:projectId/git/unstage', async (request) => {
    const projectId = requireProjectId(request);
    const input = body(request);
    if (!Array.isArray(input.paths) || !input.paths.every((item) => typeof item === 'string')) {
      throw new RunnerError(400, 'INVALID_INPUT', 'paths must be an array of strings.');
    }
    return gitUnstage(config.workspaceRoot, projectId, { paths: input.paths });
  });

  app.post('/projects/:projectId/git/commit', async (request) => {
    const projectId = requireProjectId(request);
    const input = body(request);
    return gitCommit(config.workspaceRoot, projectId, {
      message: requiredString(input, 'message', 5000),
    });
  });

  app.post('/projects/:projectId/git/push', async (request) => {
    const projectId = requireProjectId(request);
    return gitPush(config.workspaceRoot, projectId);
  });

  app.post('/projects/:projectId/git/pull', async (request) => {
    const projectId = requireProjectId(request);
    return gitPull(config.workspaceRoot, projectId);
  });

  app.get('/projects/:projectId/git/branches', async (request) => {
    const projectId = requireProjectId(request);
    return gitBranch(config.workspaceRoot, projectId, { action: 'list' });
  });

  app.post('/projects/:projectId/git/branch', async (request) => {
    const projectId = requireProjectId(request);
    const input = body(request);
    const action =
      input.action === 'create' || input.action === 'switch' || input.action === 'delete'
        ? input.action
        : 'list';
    return gitBranch(config.workspaceRoot, projectId, {
      action,
      name: optionalString(input, 'name', 200),
    });
  });

  app.get('/projects/:projectId/checkpoints/:checkpointId/preview', async (request) => {
    const projectId = requireProjectId(request);
    const checkpointId = (request.params as { checkpointId?: string }).checkpointId;
    if (!checkpointId) throw new RunnerError(400, 'INVALID_INPUT', 'checkpointId is required.');
    return previewCheckpoint(config.workspaceRoot, projectId, checkpointId);
  });

  app.post('/projects/:projectId/checkpoints/:checkpointId/snapshot', async (request) => {
    const projectId = requireProjectId(request);
    const checkpointId = (request.params as { checkpointId?: string }).checkpointId;
    if (!checkpointId) throw new RunnerError(400, 'INVALID_INPUT', 'checkpointId is required.');
    return createCheckpointSnapshot(config.workspaceRoot, projectId, checkpointId);
  });

  app.post('/projects/:projectId/checkpoints/:checkpointId/restore', async (request) => {
    const projectId = requireProjectId(request);
    const checkpointId = (request.params as { checkpointId?: string }).checkpointId;
    if (!checkpointId) throw new RunnerError(400, 'INVALID_INPUT', 'checkpointId is required.');
    const input: Record<string, unknown> =
      request.body === undefined ? {} : body(request);
    let paths: string[] | undefined;
    if (input.paths !== undefined) {
      if (!Array.isArray(input.paths) || !input.paths.every((item) => typeof item === 'string')) {
        throw new RunnerError(400, 'INVALID_INPUT', 'paths must be an array of strings.');
      }
      if (input.paths.length > 5000) {
        throw new RunnerError(400, 'INVALID_INPUT', 'paths is too long.');
      }
      paths = input.paths as string[];
    }
    return restoreCheckpoint(config.workspaceRoot, projectId, checkpointId, { paths });
  });

  app.get('/projects/:projectId/terminal', { websocket: true }, (socket, request) => {
    try {
      const header = request.headers[RUNNER_HEADER];
      const provided = Array.isArray(header) ? header[0] : header;
      if (!provided || !constantTimeEqual(provided, token)) {
        socket.close(1011, 'Unauthorized');
        return;
      }
      const projectId = requireProjectId(request);
      const cwd = queryString(request, 'cwd');
      const terminalId = queryString(request, 'terminalId');
      const since = queryNumber(request, 'since');
      void terminals
        .attach(projectId, socket, { cwd, terminalId, since })
        .catch((error) => {
          const message = redactSecrets(
            error instanceof Error ? error.message : 'Terminal start failed',
            [token],
          );
          sendSocketError(socket, 'TERMINAL_START_FAILED', message);
        });
    } catch (error) {
      sendSocketError(
        socket,
        error instanceof RunnerError ? error.code : 'TERMINAL_START_FAILED',
        error instanceof Error ? error.message : 'Terminal start failed',
      );
    }
  });

  return app;
}
