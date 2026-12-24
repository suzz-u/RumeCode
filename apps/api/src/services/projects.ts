import { and, eq } from 'drizzle-orm';
import {
  slugify,
  type AgentMode,
  type PermissionMap,
  type ProjectDto,
} from '@rumecode/shared';
import {
  parseProjectPermissionsFile,
  parseStoredPermissions,
  restrictPolicy,
} from '@rumecode/permissions';
import {
  models as modelsTable,
  projects as projectsTable,
  projectSettings as projectSettingsTable,
  type RumeDatabase,
} from '@rumecode/database';
import { ApiError, notFound } from '../lib/errors';
import type { RunnerClient } from '../lib/runner-client';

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

  async getContext(projectId: string): Promise<ProjectContextInfo> {
    const project = this.get(projectId);
    const [agentsInstructions, instructionsFile, permissionsFileRaw] = await Promise.all([
      this.readProjectText(projectId, 'AGENTS.md'),
      this.readProjectText(projectId, '.rumecode/instructions.md'),
      this.readProjectText(projectId, '.rumecode/permissions.json'),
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
