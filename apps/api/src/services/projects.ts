import { and, desc, eq, inArray } from 'drizzle-orm';
import {
  AGENTS_FILE,
  LIMITS,
  PERMISSION_KEYS,
  PROJECT_IGNORE_FILE_PATHS,
  PROJECT_INSTRUCTION_FILE_PATHS,
  PROJECT_INSTRUCTIONS_FILE,
  PROJECT_PERMISSIONS_FILE,
  permissionsFileSchema,
  permissionsFromSettings,
  slugify,
  type AgentMode,
  type AgentRunHistoryDto,
  type PermissionMap,
  type ProjectDto,
  type ProjectIgnoreFileDto,
  type ProjectIgnoreFilePath,
  type ProjectInstructionFileDto,
  type ProjectInstructionFilePath,
  type ProjectPermissionsDto,
  type ProjectPermissionsFileError,
} from '@rumecode/shared';
import {
  isStricterOrEqual,
  parseProjectPermissionsFile,
  parseStoredPermissions,
  restrictPolicy,
  serializeProjectPermissionsFile,
} from '@rumecode/permissions';
import {
  agentRuns as agentRunsTable,
  chats as chatsTable,
  models as modelsTable,
  projects as projectsTable,
  projectSettings as projectSettingsTable,
  toolCalls as toolCallsTable,
  type RumeDatabase,
} from '@rumecode/database';
import { ApiError, notFound } from '../lib/errors';
import type { RunnerClient } from '../lib/runner-client';
import { getSettings } from './settings';

type ProjectRow = typeof projectsTable.$inferSelect;

export interface ProjectContextInfo {
  project: ProjectDto;
  agentsInstructions: string | null;
  instructionsFile: string | null;
  permissionsOverlay: Partial<PermissionMap>;
  projectDbPermissions: Partial<PermissionMap>;
  permissionsFile: string | null;
}

function toDto(row: ProjectRow, isFavorite: boolean): ProjectDto {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    customInstructions: row.customInstructions,
    defaultModelId: row.defaultModelId,
    defaultMode: row.defaultMode as AgentMode,
    isFavorite,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class ProjectService {
  constructor(
    private readonly db: RumeDatabase,
    private readonly runner: RunnerClient,
  ) {}

  private getRow(id: string): ProjectRow {
    const row = this.db.select().from(projectsTable).where(eq(projectsTable.id, id)).get();
    if (!row) throw notFound('PROJECT_NOT_FOUND', 'Project was not found.');
    return row;
  }

  private favorites(): Set<string> {
    const rows = this.db
      .select()
      .from(projectSettingsTable)
      .where(eq(projectSettingsTable.key, 'favorite'))
      .all();
    return new Set(rows.filter((row) => row.value === 'true').map((row) => row.projectId));
  }

  list(): ProjectDto[] {
    const favorites = this.favorites();
    return this.db
      .select()
      .from(projectsTable)
      .all()
      .map((row) => toDto(row, favorites.has(row.id)))
      .sort((left, right) => {
        if (left.isFavorite !== right.isFavorite) return left.isFavorite ? -1 : 1;
        return right.updatedAt - left.updatedAt;
      });
  }

  get(id: string): ProjectDto {
    const favorites = this.favorites();
    return toDto(this.getRow(id), favorites.has(id));
  }

  private slugExists(slug: string): boolean {
    return Boolean(
      this.db.select({ id: projectsTable.slug }).from(projectsTable).where(eq(projectsTable.slug, slug)).get(),
    );
  }

  private uniqueSlug(name: string): string {
    const base = slugify(name) || 'project';
    if (!this.slugExists(base)) return base;
    for (let index = 2; index < 10_000; index += 1) {
      const candidate = `${base}-${index}`;
      if (!this.slugExists(candidate)) return candidate;
    }
    return `${base}-${Date.now().toString(36)}`;
  }

  private validateDefaultModel(modelId: string | null | undefined): void {
    if (!modelId) return;
    const exists = this.db
      .select({ id: modelsTable.id })
      .from(modelsTable)
      .where(eq(modelsTable.id, modelId))
      .get();
    if (!exists) throw new ApiError(400, 'MODEL_NOT_FOUND', 'The selected default model does not exist.');
  }

  async create(input: { name: string; description?: string }): Promise<ProjectDto> {
    const projectId = `project_${globalThis.crypto.randomUUID()}`;
    const now = Date.now();
    const slug = this.uniqueSlug(input.name);
    await this.runner.createProject(projectId);
    try {
      this.db
        .insert(projectsTable)
        .values({
          id: projectId,
          name: input.name,
          slug,
          description: input.description ?? '',
          customInstructions: '',
          defaultModelId: null,
          defaultMode: 'ask',
          createdAt: now,
          updatedAt: now,
        })
        .run();
    } catch (error) {
      await this.runner.deleteProject(projectId).catch(() => undefined);
      throw error;
    }
    return this.get(projectId);
  }

  async cloneFromGit(input: { url: string; name?: string }): Promise<ProjectDto> {
    let url: URL;
    try {
      url = new URL(input.url);
    } catch {
      throw new ApiError(400, 'INVALID_GIT_URL', 'The Git URL is invalid.');
    }
    if (url.protocol !== 'https:') {
      throw new ApiError(400, 'INVALID_GIT_URL', 'Use an https Git URL.');
    }
    const repoName = decodeURIComponent(
      url.pathname.split('/').filter(Boolean).pop()?.replace(/\.git$/i, '') ?? '',
    );
    const name = input.name?.trim() || repoName || 'Cloned project';
    const projectId = `project_${globalThis.crypto.randomUUID()}`;
    const slug = this.uniqueSlug(name);
    const now = Date.now();
    await this.runner.cloneProject(projectId, input.url);
    try {
      this.db
        .insert(projectsTable)
        .values({
          id: projectId,
          name,
          slug,
          description: '',
          customInstructions: '',
          defaultModelId: null,
          defaultMode: 'ask',
          createdAt: now,
          updatedAt: now,
        })
        .run();
    } catch (error) {
      await this.runner.deleteProject(projectId).catch(() => undefined);
      throw error;
    }
    return this.get(projectId);
  }

  async importZip(input: { name: string; data: Buffer }): Promise<ProjectDto> {
    const projectId = `project_${globalThis.crypto.randomUUID()}`;
    const slug = this.uniqueSlug(input.name);
    const now = Date.now();
    await this.runner.createProject(projectId);
    try {
      await this.runner.importProjectZip(projectId, input.data);
      this.db
        .insert(projectsTable)
        .values({
          id: projectId,
          name: input.name,
          slug,
          description: '',
          customInstructions: '',
          defaultModelId: null,
          defaultMode: 'ask',
          createdAt: now,
          updatedAt: now,
        })
        .run();
    } catch (error) {
      await this.runner.deleteProject(projectId).catch(() => undefined);
      throw error;
    }
    return this.get(projectId);
  }

  update(
    id: string,
    input: {
      name?: string;
      description?: string;
      customInstructions?: string;
      defaultModelId?: string | null;
      defaultMode?: AgentMode;
    },
  ): ProjectDto {
    const row = this.getRow(id);
    if (input.defaultModelId !== undefined) this.validateDefaultModel(input.defaultModelId);
    const patch: Partial<typeof projectsTable.$inferInsert> = { updatedAt: Date.now() };
    if (input.name !== undefined) patch.name = input.name;
    if (input.description !== undefined) patch.description = input.description;
    if (input.customInstructions !== undefined) patch.customInstructions = input.customInstructions;
    if (input.defaultModelId !== undefined) patch.defaultModelId = input.defaultModelId;
    if (input.defaultMode !== undefined) patch.defaultMode = input.defaultMode;
    this.db.update(projectsTable).set(patch).where(eq(projectsTable.id, id)).run();
    return this.get(id);
  }

  async delete(id: string): Promise<void> {
    this.getRow(id);
    await this.runner.deleteProject(id);
    this.db.delete(projectsTable).where(eq(projectsTable.id, id)).run();
  }

  setFavorite(id: string, favorite: boolean): ProjectDto {
    this.getRow(id);
    const value = favorite ? 'true' : 'false';
    this.db
      .insert(projectSettingsTable)
      .values({ projectId: id, key: 'favorite', value })
      .onConflictDoUpdate({
        target: [projectSettingsTable.projectId, projectSettingsTable.key],
        set: { value },
      })
      .run();
    return this.get(id);
  }

  private async readProjectText(projectId: string, path: string): Promise<string | null> {
    try {
      const result = await this.runner.readFile(projectId, { path, mode: 'user' });
      if (result.binary) return null;
      return result.content;
    } catch (error) {
      if (error instanceof ApiError) return null;
      throw error;
    }
  }

  private async readPermissionsFileRaw(projectId: string): Promise<string | null> {
    try {
      const result = await this.runner.readFile(projectId, {
        path: PROJECT_PERMISSIONS_FILE,
        mode: 'user',
      });
      if (result.binary) return null;
      return result.content;
    } catch (error) {
      if (error instanceof ApiError && error.statusCode === 404) return null;
      throw error;
    }
  }

  private parsePermissionsFileText(raw: string | null): {
    permissions: Partial<PermissionMap>;
    fileError: ProjectPermissionsFileError | null;
  } {
    if (!raw || !raw.trim()) return { permissions: {}, fileError: null };
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { permissions: {}, fileError: 'invalid_json' };
    }
    const result = permissionsFileSchema.safeParse(parsed);
    if (!result.success) return { permissions: {}, fileError: 'invalid_schema' };
    return { permissions: parseProjectPermissionsFile(result.data), fileError: null };
  }

  async getPermissions(id: string): Promise<ProjectPermissionsDto> {
    const project = this.get(id);
    const raw = await this.readPermissionsFileRaw(project.id);
    const { permissions, fileError } = this.parsePermissionsFileText(raw);
    const globalPolicy = permissionsFromSettings(getSettings(this.db));
    const dbRow = this.db
      .select()
      .from(projectSettingsTable)
      .where(eq(projectSettingsTable.projectId, project.id))
      .all()
      .find((row) => row.key === 'permissions');
    const projectDbPermissions = dbRow ? parseStoredPermissions(dbRow.value) : {};
    const effectivePolicy = restrictPolicy(
      restrictPolicy(globalPolicy, projectDbPermissions),
      permissions,
    );
    return {
      globalPolicy,
      projectOverrides: permissions,
      effectivePolicy,
      fileError,
    };
  }

  async updatePermissions(
    id: string,
    overrides: Partial<PermissionMap>,
  ): Promise<ProjectPermissionsDto> {
    const project = this.get(id);
    const globalPolicy = permissionsFromSettings(getSettings(this.db));
    const sanitized: Partial<PermissionMap> = {};
    const violations: string[] = [];
    for (const key of PERMISSION_KEYS) {
      const value = overrides[key];
      if (!value) continue;
      if (!isStricterOrEqual(value, globalPolicy[key])) {
        violations.push(`${key}: ${value} is looser than global ${globalPolicy[key]}`);
        continue;
      }
      sanitized[key] = value;
    }
    if (violations.length > 0) {
      throw new ApiError(
        400,
        'PERMISSION_TOO_LOOSE',
        'Project permissions cannot be looser than the global settings.',
        { details: violations.join('; ') },
      );
    }
    const file = serializeProjectPermissionsFile(sanitized);
    await this.runner.writeFile(project.id, {
      path: PROJECT_PERMISSIONS_FILE,
      content: `${JSON.stringify(file, null, 2)}\n`,
      mode: 'user',
      overwrite: true,
    });
    return this.getPermissions(project.id);
  }

  async getIgnoreFiles(id: string): Promise<ProjectIgnoreFileDto[]> {
    const project = this.get(id);
    const files: ProjectIgnoreFileDto[] = [];
    for (const filePath of PROJECT_IGNORE_FILE_PATHS) {
      const info = await this.runner.getFileInfo(project.id, {
        path: filePath,
        mode: 'user',
      });
      if (!info.exists) {
        files.push({ path: filePath, exists: false, content: '' });
        continue;
      }
      if (info.type === 'directory') {
        throw new ApiError(
          400,
          'INVALID_IGNORE_FILE',
          `${filePath} is a directory, not a file.`,
        );
      }
      const result = await this.runner.readFile(project.id, {
        path: filePath,
        mode: 'user',
      });
      files.push({
        path: filePath,
        exists: true,
        content: result.binary ? '' : result.content,
      });
    }
    return files;
  }

  async updateIgnoreFile(
    id: string,
    input: { path: ProjectIgnoreFilePath; content: string },
  ): Promise<ProjectIgnoreFileDto> {
    const project = this.get(id);
    if (input.content.includes('\0')) {
      throw new ApiError(400, 'INVALID_IGNORE_FILE', 'Ignore files cannot contain null bytes.');
    }
    if (Buffer.byteLength(input.content, 'utf8') > LIMITS.fileWriteBytes) {
      throw new ApiError(413, 'FILE_TOO_LARGE', 'The ignore file exceeds the write size limit.');
    }
    await this.runner.writeFile(project.id, {
      path: input.path,
      content: input.content,
      mode: 'user',
      overwrite: true,
    });
    return { path: input.path, exists: true, content: input.content };
  }

  async getInstructionFiles(id: string): Promise<ProjectInstructionFileDto[]> {
    const project = this.get(id);
    const files: ProjectInstructionFileDto[] = [];
    for (const filePath of PROJECT_INSTRUCTION_FILE_PATHS) {
      const info = await this.runner.getFileInfo(project.id, {
        path: filePath,
        mode: 'user',
      });
      if (!info.exists) {
        files.push({ path: filePath, exists: false, content: '' });
        continue;
      }
      if (info.type === 'directory') {
        throw new ApiError(
          400,
          'INVALID_INSTRUCTION_FILE',
          `${filePath} is a directory, not a file.`,
        );
      }
      const result = await this.runner.readFile(project.id, {
        path: filePath,
        mode: 'user',
      });
      files.push({
        path: filePath,
        exists: true,
        content: result.binary ? '' : result.content,
      });
    }
    return files;
  }

  async updateInstructionFile(
    id: string,
    input: { path: ProjectInstructionFilePath; content: string },
  ): Promise<ProjectInstructionFileDto> {
    const project = this.get(id);
    if (input.content.includes('\0')) {
      throw new ApiError(
        400,
        'INVALID_INSTRUCTION_FILE',
        'Instruction files cannot contain null bytes.',
      );
    }
    if (Buffer.byteLength(input.content, 'utf8') > LIMITS.fileWriteBytes) {
      throw new ApiError(
        413,
        'FILE_TOO_LARGE',
        'The instruction file exceeds the write size limit.',
      );
    }
    await this.runner.writeFile(project.id, {
      path: input.path,
      content: input.content,
      mode: 'user',
      overwrite: true,
    });
    return { path: input.path, exists: true, content: input.content };
  }

  async listAgentRuns(projectId: string, limit = 50): Promise<AgentRunHistoryDto[]> {
    this.get(projectId);
    const capped = Math.min(Math.max(Math.floor(limit), 1), 200);
    const rows = this.db
      .select({ run: agentRunsTable, chatTitle: chatsTable.title })
      .from(agentRunsTable)
      .innerJoin(chatsTable, eq(agentRunsTable.chatId, chatsTable.id))
      .where(eq(chatsTable.projectId, projectId))
      .orderBy(desc(agentRunsTable.startedAt))
      .limit(capped)
      .all();
    if (rows.length === 0) return [];
    const chatIds = [...new Set(rows.map((row) => row.run.chatId))];
    const toolRows = this.db
      .select({ chatId: toolCallsTable.chatId, createdAt: toolCallsTable.createdAt })
      .from(toolCallsTable)
      .where(inArray(toolCallsTable.chatId, chatIds))
      .all();
    const toolsByChat = new Map<string, number[]>();
    for (const tool of toolRows) {
      const list = toolsByChat.get(tool.chatId) ?? [];
      list.push(tool.createdAt);
      toolsByChat.set(tool.chatId, list);
    }
    const runsByChat = new Map<string, typeof rows>();
    for (const row of rows) {
      const list = runsByChat.get(row.run.chatId) ?? [];
      list.push(row);
      runsByChat.set(row.run.chatId, list);
    }
    const now = Date.now();
    return rows.map((row) => {
      const run = row.run;
      const chatRuns = runsByChat.get(run.chatId) ?? [];
      const olderIndex = chatRuns.findIndex((entry) => entry.run.id === run.id);
      const newerRun = olderIndex > 0 ? chatRuns[olderIndex - 1]?.run : null;
      const upperBound = newerRun ? newerRun.startedAt : Number.MAX_SAFE_INTEGER;
      const toolCallCount = (toolsByChat.get(run.chatId) ?? []).filter(
        (createdAt) => createdAt >= run.startedAt && createdAt < upperBound,
      ).length;
      const durationMs =
        run.finishedAt !== null
          ? run.activeMs
          : run.activeMs +
            (run.segmentStartedAt !== null ? Math.max(0, now - run.segmentStartedAt) : 0);
      return {
        id: run.id,
        chatId: run.chatId,
        chatTitle: row.chatTitle,
        status: run.status,
        modelName: null,
        steps: run.steps,
        inputTokens: run.inputTokens,
        outputTokens: run.outputTokens,
        costUsd: run.costUsd,
        durationMs,
        toolCallCount,
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
        errorCode: run.errorCode,
        errorMessage: run.errorMessage,
      };
    });
  }

  async getContext(projectId: string): Promise<ProjectContextInfo> {
    const project = this.get(projectId);
    const [agentsInstructions, instructionsFile, permissionsFileRaw] = await Promise.all([
      this.readProjectText(projectId, AGENTS_FILE),
      this.readProjectText(projectId, PROJECT_INSTRUCTIONS_FILE),
      this.readProjectText(projectId, PROJECT_PERMISSIONS_FILE),
    ]);
    let permissionsFile: Partial<PermissionMap> = {};
    if (permissionsFileRaw) {
      try {
        permissionsFile = parseProjectPermissionsFile(JSON.parse(permissionsFileRaw));
      } catch {
        permissionsFile = {};
      }
    }
    const dbRow = this.db
      .select()
      .from(projectSettingsTable)
      .where(eq(projectSettingsTable.projectId, projectId))
      .all()
      .find((row) => row.key === 'permissions');
    const projectDbPermissions = dbRow ? parseStoredPermissions(dbRow.value) : {};
    const openPolicy: PermissionMap = {
      'fs.read': 'allow',
      'fs.write': 'allow',
      'fs.delete': 'allow',
      'command.execute': 'allow',
      'git.write': 'allow',
      'task.write': 'allow',
      network: 'allow',
      'checkpoint.restore': 'allow',
    };
    return {
      project,
      agentsInstructions,
      instructionsFile,
      permissionsOverlay: restrictPolicy(
        restrictPolicy(openPolicy, projectDbPermissions),
        permissionsFile,
      ),
      projectDbPermissions,
      permissionsFile: permissionsFileRaw,
    };
  }

  setProjectPermissions(
    id: string,
    permissions: Partial<PermissionMap> | null,
  ): ProjectDto {
    this.getRow(id);
    if (permissions === null) {
      this.db
        .delete(projectSettingsTable)
        .where(
          and(
            eq(projectSettingsTable.projectId, id),
            eq(projectSettingsTable.key, 'permissions'),
          ),
        )
        .run();
      return this.get(id);
    }
    const value = JSON.stringify(permissions);
    this.db
      .insert(projectSettingsTable)
      .values({ projectId: id, key: 'permissions', value })
      .onConflictDoUpdate({
        target: [projectSettingsTable.projectId, projectSettingsTable.key],
        set: { value },
      })
      .run();
    return this.get(id);
  }
}
