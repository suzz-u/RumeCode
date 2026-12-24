import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import path from 'node:path';
import { RunnerError, isNodeError } from './errors';

const PROJECT_ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;

export function validateProjectId(projectId: string): string {
  if (!PROJECT_ID_PATTERN.test(projectId)) {
    throw new RunnerError(400, 'INVALID_PROJECT_ID', 'Project ID is invalid');
  }
  return projectId;
}

export function projectsRoot(workspaceRoot: string): string {
  return path.join(workspaceRoot, 'projects');
}

export function projectDirectory(workspaceRoot: string, projectId: string): string {
  return path.join(projectsRoot(workspaceRoot), validateProjectId(projectId));
}

export function checkpointStateRoot(workspaceRoot: string, projectId: string): string {
  return path.join(workspaceRoot, '.rumecode-state', 'checkpoints', validateProjectId(projectId));
}

export async function ensureWorkspaceRoots(workspaceRoot: string): Promise<void> {
  await fsPromises.mkdir(projectsRoot(workspaceRoot), { recursive: true });
  await fsPromises.mkdir(path.join(workspaceRoot, '.rumecode-state'), { recursive: true });
}

async function writeIfMissing(filePath: string, content: string): Promise<void> {
  try {
    await fsPromises.writeFile(filePath, content, { mode: 0o644, flag: 'wx' });
  } catch (error) {
    if (!isNodeError(error, 'EEXIST')) throw error;
  }
}

export async function initializeProjectConfig(projectRoot: string): Promise<void> {
  const configDir = path.join(projectRoot, '.rumecode');
  try {
    const stat = await fsPromises.lstat(configDir);
    if (stat.isSymbolicLink()) return;
    if (!stat.isDirectory()) return;
  } catch (error) {
    if (!isNodeError(error, 'ENOENT')) throw error;
    await fsPromises.mkdir(configDir, { recursive: true, mode: 0o755 });
  }

  await writeIfMissing(
    path.join(configDir, 'config.json'),
    `${JSON.stringify({ version: 1 }, null, 2)}\n`,
  );
  await writeIfMissing(path.join(configDir, 'instructions.md'), '');
  await writeIfMissing(path.join(configDir, 'permissions.json'), '{}\n');
  await writeIfMissing(path.join(configDir, 'ignore'), '');
}

export async function createProjectDirectory(
  workspaceRoot: string,
  projectId: string,
): Promise<void> {
  await ensureWorkspaceRoots(workspaceRoot);
  const directory = projectDirectory(workspaceRoot, projectId);
  try {
    await fsPromises.mkdir(directory, { recursive: false, mode: 0o755 });
  } catch (error) {
    if (!isNodeError(error, 'EEXIST')) throw error;
    const stat = await fsPromises.lstat(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) {
      throw new RunnerError(409, 'PROJECT_EXISTS', 'A project with this ID already exists');
    }
  }
  await initializeProjectConfig(directory);
}

export async function ensureProjectDirectory(
  workspaceRoot: string,
  projectId: string,
): Promise<string> {
  const directory = projectDirectory(workspaceRoot, projectId);
  try {
    const stat = await fsPromises.lstat(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) {
      throw new RunnerError(404, 'PROJECT_NOT_FOUND', 'Project workspace was not found');
    }
    return directory;
  } catch (error) {
    if (isNodeError(error, 'ENOENT')) {
      throw new RunnerError(404, 'PROJECT_NOT_FOUND', 'Project workspace was not found');
    }
    throw error;
  }
}

export async function deleteProjectDirectory(
  workspaceRoot: string,
  projectId: string,
): Promise<void> {
  const directory = projectDirectory(workspaceRoot, projectId);
  const stateDirectory = checkpointStateRoot(workspaceRoot, projectId);
  await fsPromises.rm(directory, { recursive: true, force: true });
  await fsPromises.rm(stateDirectory, { recursive: true, force: true });
}

export async function projectExists(workspaceRoot: string, projectId: string): Promise<boolean> {
  try {
    await fsPromises.access(projectDirectory(workspaceRoot, projectId), fs.constants.R_OK);
    return true;
  } catch {
    return false;
  }
}
