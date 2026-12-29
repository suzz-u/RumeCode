import type { FastifyInstance } from 'fastify';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  createId,
  checkpointRestoreRequestSchema,
  fileCreateSchema,
  fileDeleteSchema,
  fileMoveSchema,
  fileWriteSchema,
  gitCloneSchema,
  gitRestoreFileSchema,
  projectCreateSchema,
  projectIgnoreFileUpdateSchema,
  projectInstructionFileUpdateSchema,
  projectPermissionsUpdateSchema,
  projectUpdateSchema,
  searchReplaceSchema,
  type CheckpointDto,
} from '@rumecode/shared';
import {
  chats as chatsTable,
  checkpoints as checkpointsTable,
} from '@rumecode/database';
import { sanitizeFilename } from '@rumecode/security';
import type { AppContext } from '../context';
import { conflict, notFound, badRequest } from '../lib/errors';
import {
  parseBody,
  queryBoolean,
  queryNumber,
  queryString,
  routeString,
} from '../lib/http';

const favoriteSchema = z.object({ favorite: z.boolean() });
const gitAddSchema = z.object({
  paths: z.array(z.string().min(1).max(1000)).min(1).max(200),
});
const gitCommitSchema = z.object({
  message: z.string().trim().min(1).max(5000),
});
const gitBranchSchema = z.object({
  action: z.enum(['list', 'create', 'switch', 'delete']).default('list'),
  name: z.string().min(1).max(200).optional(),
});
const checkpointCreateSchema = z.object({
  label: z.string().trim().min(1).max(200).optional(),
});

function mapCheckpoint(row: typeof checkpointsTable.$inferSelect): CheckpointDto {
  const rawKind = row.kind;
  const kind = rawKind === 'snapshot' || rawKind === 'changes' ? rawKind : null;
  return {
    id: row.id,
    projectId: row.projectId,
    chatId: row.chatId,
    messageId: row.messageId,
    label: row.label,
    createdAt: row.createdAt,
    restoredAt: row.restoredAt,
    kind,
    fileCount: row.fileCount,
    totalBytes: row.totalBytes,
  };
}

function safeDownloadName(value: string): string {
  return sanitizeFilename(value).replaceAll('"', "'");
}

function mimeForPath(value: string): string {
  const extension = value.toLowerCase().split('.').pop() ?? '';
  const map: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    ico: 'image/x-icon',
    pdf: 'application/pdf',
    html: 'text/html; charset=utf-8',
    htm: 'text/html; charset=utf-8',
    css: 'text/css; charset=utf-8',
    js: 'text/javascript; charset=utf-8',
    json: 'application/json; charset=utf-8',
    md: 'text/markdown; charset=utf-8',
    txt: 'text/plain; charset=utf-8',
  };
  return map[extension] ?? 'application/octet-stream';
}

export async function registerProjectRoutes(
  app: FastifyInstance,
  context: AppContext,
): Promise<void> {
  app.get('/api/projects', async () => ({ projects: context.projects.list() }));

  app.post('/api/projects', async (request) => {
    const input = parseBody(request, projectCreateSchema);
    return { project: await context.projects.create(input) };
  });

  app.post('/api/projects/clone', async (request) => {
    const input = parseBody(request, gitCloneSchema);
    return { project: await context.projects.cloneFromGit(input) };
  });

  app.post(
    '/api/projects/import-zip',
    { bodyLimit: 60 * 1024 * 1024 },
    async (request) => {
      if (!Buffer.isBuffer(request.body)) {
        throw badRequest('INVALID_ZIP', 'Send a ZIP body with Content-Type application/zip.');
      }
      const rawName = queryString(request, 'name')?.trim() ?? '';
      const name = rawName ? rawName.slice(0, 120) : 'Imported project';
      return {
        project: await context.projects.importZip({ name, data: request.body }),
      };
    },
  );

  app.get('/api/projects/:id', async (request) => {
    const id = routeString(request, 'id');
    return { project: context.projects.get(id) };
  });

  app.patch('/api/projects/:id', async (request) => {
    const id = routeString(request, 'id');
    const input = parseBody(request, projectUpdateSchema);
    return { project: context.projects.update(id, input) };
  });

  app.post('/api/projects/:id/favorite', async (request) => {
    const id = routeString(request, 'id');
    const input = parseBody(request, favoriteSchema);
    return { project: context.projects.setFavorite(id, input.favorite) };
  });

  app.get('/api/projects/:id/permissions', async (request) => {
    const id = routeString(request, 'id');
    return { permissions: await context.projects.getPermissions(id) };
  });

  app.put('/api/projects/:id/permissions', async (request) => {
    const id = routeString(request, 'id');
    const input = parseBody(request, projectPermissionsUpdateSchema);
    return { permissions: await context.projects.updatePermissions(id, input.permissions) };
  });

  app.get('/api/projects/:id/agent-runs', async (request) => {
    const id = routeString(request, 'id');
    return { runs: await context.projects.listAgentRuns(id, queryNumber(request, 'limit') ?? 50) };
  });

  app.get('/api/projects/:id/ignore-files', async (request) => {
    const id = routeString(request, 'id');
    return { files: await context.projects.getIgnoreFiles(id) };
  });

  app.put('/api/projects/:id/ignore-files', async (request) => {
    const id = routeString(request, 'id');
    const input = parseBody(request, projectIgnoreFileUpdateSchema);
    return { file: await context.projects.updateIgnoreFile(id, input) };
  });

  app.get('/api/projects/:id/instruction-files', async (request) => {
    const id = routeString(request, 'id');
    return { files: await context.projects.getInstructionFiles(id) };
  });

  app.put('/api/projects/:id/instruction-files', async (request) => {
    const id = routeString(request, 'id');
    const input = parseBody(request, projectInstructionFileUpdateSchema);
    return { file: await context.projects.updateInstructionFile(id, input) };
  });

  app.delete('/api/projects/:id', async (request) => {
    const id = routeString(request, 'id');
    const project = context.projects.get(id);
    const projectChats = context.db
      .select({ id: chatsTable.id })
      .from(chatsTable)
      .where(eq(chatsTable.projectId, project.id))
      .all();
    if (projectChats.some((chat) => context.agent.isActive(chat.id))) {
      throw conflict('PROJECT_BUSY', 'Stop the agent in this project before deleting it.');
    }
    await context.projects.delete(id);
    for (const chat of projectChats) context.events.clear(chat.id);
    return { ok: true };
  });

  app.get('/api/projects/:id/export-zip', async (request, reply) => {
    const id = routeString(request, 'id');
    const project = context.projects.get(id);
    const buffer = await context.runner.exportProjectZip(id);
    const filename = safeDownloadName(`${project.slug}.zip`);
    await reply
      .header('content-type', 'application/zip')
      .header('content-disposition', `attachment; filename="${filename}"`)
      .header('cache-control', 'no-store')
      .send(buffer);
  });

  app.get('/api/projects/:id/tree', async (request) => {
    const id = routeString(request, 'id');
    return context.runner.listDirectory(id, {
      path: queryString(request, 'path') ?? '',
      depth: queryNumber(request, 'depth') ?? 1,
      mode: 'user',
      showIgnored: queryBoolean(request, 'showIgnored'),
    });
  });

  app.get('/api/projects/:id/file', async (request) => {
    const id = routeString(request, 'id');
    const path = queryString(request, 'path');
    if (!path) throw badRequest('INVALID_INPUT', 'path is required.');
    return context.runner.readFile(id, { path, mode: 'user' });
  });

  app.put('/api/projects/:id/file', async (request) => {
    const id = routeString(request, 'id');
    const input = parseBody(request, fileWriteSchema);
    return context.runner.writeFile(id, {
      path: input.path,
      content: input.content,
      mode: 'user',
      overwrite: true,
    });
  });

  app.post('/api/projects/:id/files', async (request) => {
    const id = routeString(request, 'id');
    const input = parseBody(request, fileCreateSchema);
    if (input.directory) {
      return context.runner.createDirectory(id, {
        path: input.path,
        mode: 'user',
      });
    }
    return context.runner.writeFile(id, {
      path: input.path,
      content: input.content,
      mode: 'user',
      overwrite: false,
    });
  });

  app.post('/api/projects/:id/files/move', async (request) => {
    const id = routeString(request, 'id');
    const input = parseBody(request, fileMoveSchema);
    if (input.copy) {
      return context.runner.copyFile(id, {
        source: input.from,
        destination: input.to,
        mode: 'user',
      });
    }
    return context.runner.moveFile(id, {
      from: input.from,
      to: input.to,
      mode: 'user',
    });
  });

  app.post('/api/projects/:id/files/delete', async (request) => {
    const id = routeString(request, 'id');
    const input = parseBody(request, fileDeleteSchema);
    return context.runner.deleteFile(id, {
      path: input.path,
      recursive: true,
      mode: 'user',
    });
  });

  app.get('/api/projects/:id/file-info', async (request) => {
    const id = routeString(request, 'id');
    const path = queryString(request, 'path');
    if (path === undefined) throw badRequest('INVALID_INPUT', 'path is required.');
    return context.runner.getFileInfo(id, { path, mode: 'user' });
  });

  app.get('/api/projects/:id/files/download', async (request, reply) => {
    const id = routeString(request, 'id');
    const path = queryString(request, 'path');
    if (!path) throw badRequest('INVALID_INPUT', 'path is required.');
    const data = await context.runner.readRawFile(id, path);
    const filename = safeDownloadName(path.split('/').pop() ?? 'file');
    const inline = queryBoolean(request, 'inline');
    const response = reply
      .header('content-type', mimeForPath(path))
      .header('cache-control', 'no-store');
    if (!inline) response.header('content-disposition', `attachment; filename="${filename}"`);
    await response.send(data);
  });

  app.post(
    '/api/projects/:id/files/upload',
    { bodyLimit: 60 * 1024 * 1024 },
    async (request) => {
      const id = routeString(request, 'id');
      const path = queryString(request, 'path');
      if (!path) throw badRequest('INVALID_INPUT', 'path is required.');
      if (!Buffer.isBuffer(request.body)) {
        throw badRequest('INVALID_UPLOAD', 'Send a binary body with Content-Type application/octet-stream.');
      }
      return context.runner.uploadFile(id, path, request.body);
    },
  );

  app.get('/api/projects/:id/search/files', async (request) => {
    const id = routeString(request, 'id');
    const pattern = queryString(request, 'pattern');
    if (!pattern) throw badRequest('INVALID_INPUT', 'pattern is required.');
    return context.runner.searchFiles(id, {
      pattern,
      path: queryString(request, 'path'),
      mode: 'user',
      maxResults: queryNumber(request, 'maxResults'),
    });
  });

  app.get('/api/projects/:id/search/content', async (request) => {
    const id = routeString(request, 'id');
    const pattern = queryString(request, 'pattern');
    if (!pattern) throw badRequest('INVALID_INPUT', 'pattern is required.');
    return context.runner.searchContent(id, {
      pattern,
      path: queryString(request, 'path'),
      regex: queryBoolean(request, 'regex'),
      caseSensitive: queryBoolean(request, 'caseSensitive'),
      mode: 'user',
      maxResults: queryNumber(request, 'maxResults'),
    });
  });

  app.post('/api/projects/:id/search/replace/preview', async (request) => {
    const id = routeString(request, 'id');
    const input = parseBody(request, searchReplaceSchema);
    return context.runner.previewReplaceContent(id, {
      pattern: input.pattern,
      replacement: input.replacement,
      path: input.path,
      regex: input.regex,
      caseSensitive: input.caseSensitive,
      mode: 'user',
    });
  });

  app.post('/api/projects/:id/search/replace', async (request) => {
    const id = routeString(request, 'id');
    const input = parseBody(request, searchReplaceSchema);
    return context.runner.replaceContent(id, {
      pattern: input.pattern,
      replacement: input.replacement,
      path: input.path,
      regex: input.regex,
      caseSensitive: input.caseSensitive,
      mode: 'user',
    });
  });

  app.get('/api/projects/:id/dependencies', async (request) => {
    const id = routeString(request, 'id');
    return context.runner.inspectDependencies(id);
  });

  app.get('/api/projects/:id/git/status', async (request) => {
    return context.runner.gitStatus(routeString(request, 'id'));
  });

  app.get('/api/projects/:id/git/diff', async (request) => {
    const id = routeString(request, 'id');
    return context.runner.gitDiff(id, {
      path: queryString(request, 'path'),
      staged: queryBoolean(request, 'staged'),
    });
  });

  app.get('/api/projects/:id/git/log', async (request) => {
    const id = routeString(request, 'id');
    return context.runner.gitLog(id, {
      limit: queryNumber(request, 'limit'),
      path: queryString(request, 'path'),
    });
  });

  app.get('/api/projects/:id/git/show', async (request) => {
    const id = routeString(request, 'id');
    return context.runner.gitShow(id, queryString(request, 'ref'));
  });

  app.get('/api/projects/:id/git/commit-files', async (request) => {
    const id = routeString(request, 'id');
    return context.runner.gitCommitFiles(id, queryString(request, 'ref'));
  });

  app.get('/api/projects/:id/git/commit-file', async (request) => {
    const id = routeString(request, 'id');
    const path = queryString(request, 'path');
    if (!path) throw badRequest('INVALID_INPUT', 'path is required.');
    return context.runner.gitReadCommitFile(id, { ref: queryString(request, 'ref'), path });
  });

  app.post('/api/projects/:id/git/restore-file', async (request) => {
    const id = routeString(request, 'id');
    const input = parseBody(request, gitRestoreFileSchema);
    context.projects.get(id);
    const file = await context.runner.gitReadCommitFile(id, input);
    if (file.binary) {
      throw badRequest('BINARY_FILE', 'The file in this commit is binary and cannot be restored as text.');
    }
    const result = await context.runner.writeFile(id, {
      path: input.path,
      content: file.content,
      mode: 'user',
      overwrite: true,
    });
    return { path: result.path, restoredFrom: input.ref, content: file.content };
  });

  app.get('/api/projects/:id/git/branches', async (request) => {
    return context.runner.gitBranches(routeString(request, 'id'));
  });

  app.post('/api/projects/:id/git/init', async (request) => {
    return context.runner.gitInit(routeString(request, 'id'));
  });

  app.post('/api/projects/:id/git/add', async (request) => {
    const id = routeString(request, 'id');
    const input = parseBody(request, gitAddSchema);
    return context.runner.gitAdd(id, input.paths);
  });

  app.post('/api/projects/:id/git/unstage', async (request) => {
    const id = routeString(request, 'id');
    const input = parseBody(request, gitAddSchema);
    return context.runner.gitUnstage(id, input.paths);
  });

  app.post('/api/projects/:id/git/commit-message', async (request) => {
    const id = routeString(request, 'id');
    return context.commitMessage.generate(id);
  });

  app.post('/api/projects/:id/git/push', async (request) => {
    const id = routeString(request, 'id');
    return context.runner.gitPush(id);
  });

  app.post('/api/projects/:id/git/pull', async (request) => {
    const id = routeString(request, 'id');
    return context.runner.gitPull(id);
  });

  app.post('/api/projects/:id/git/commit', async (request) => {
    const id = routeString(request, 'id');
    const input = parseBody(request, gitCommitSchema);
    return context.runner.gitCommit(id, input.message);
  });

  app.post('/api/projects/:id/git/branch', async (request) => {
    const id = routeString(request, 'id');
    const input = parseBody(request, gitBranchSchema);
    return context.runner.gitBranch(id, input);
  });

  app.get('/api/projects/:id/checkpoints', async (request) => {
    const id = routeString(request, 'id');
    context.projects.get(id);
    const rows = context.db
      .select()
      .from(checkpointsTable)
      .where(eq(checkpointsTable.projectId, id))
      .orderBy(desc(checkpointsTable.createdAt))
      .all();
    return { checkpoints: rows.map(mapCheckpoint) };
  });

  app.post('/api/projects/:id/checkpoints', async (request) => {
    const id = routeString(request, 'id');
    context.projects.get(id);
    const input = parseBody(request, checkpointCreateSchema);
    const checkpointId = createId('checkpoint');
    const label = input.label ?? 'Manual checkpoint';
    const snapshot = await context.runner.createCheckpointSnapshot(id, checkpointId);
    const now = snapshot.createdAt;
    context.db
      .insert(checkpointsTable)
      .values({
        id: checkpointId,
        projectId: id,
        chatId: null,
        messageId: null,
        label,
        createdAt: now,
        restoredAt: null,
        kind: 'snapshot',
        fileCount: snapshot.fileCount,
        totalBytes: snapshot.totalBytes,
      })
      .run();
    const row = context.db
      .select()
      .from(checkpointsTable)
      .where(eq(checkpointsTable.id, checkpointId))
      .get()!;
    return { checkpoint: mapCheckpoint(row) };
  });

  app.get('/api/projects/:id/checkpoints/:checkpointId/preview', async (request) => {
    const id = routeString(request, 'id');
    const checkpointId = routeString(request, 'checkpointId');
    const checkpoint = context.db
      .select()
      .from(checkpointsTable)
      .where(eq(checkpointsTable.id, checkpointId))
      .get();
    if (!checkpoint || checkpoint.projectId !== id) {
      throw notFound('CHECKPOINT_NOT_FOUND', 'Checkpoint was not found in this project.');
    }
    return context.runner.previewCheckpoint(id, checkpointId);
  });

  app.post('/api/projects/:id/checkpoints/:checkpointId/restore', async (request) => {
    const id = routeString(request, 'id');
    const checkpointId = routeString(request, 'checkpointId');
    const checkpoint = context.db
      .select()
      .from(checkpointsTable)
      .where(eq(checkpointsTable.id, checkpointId))
      .get();
    if (!checkpoint || checkpoint.projectId !== id) {
      throw notFound('CHECKPOINT_NOT_FOUND', 'Checkpoint was not found in this project.');
    }
    const input = parseBody(request, checkpointRestoreRequestSchema);
    const result = await context.runner.restoreCheckpoint(id, checkpointId, input.paths);
    context.db
      .update(checkpointsTable)
      .set({ restoredAt: Date.now() })
      .where(eq(checkpointsTable.id, checkpointId))
      .run();
    return result;
  });
}
