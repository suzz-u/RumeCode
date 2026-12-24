import AdmZip from 'adm-zip';
import fs from 'node:fs/promises';
import path from 'node:path';
import { normalizeWorkspacePath, resolveWorkspacePath } from '@rumecode/security';
import { RunnerError, isNodeError } from './errors';
import { initializeProjectConfig, ensureProjectDirectory, validateProjectId } from './workspace';
import { withProjectLock } from './lock';

const MAX_ZIP_ENTRIES = 10_000;
const MAX_UNCOMPRESSED_BYTES = 200 * 1024 * 1024;
const MAX_EXPORT_FILES = 10_000;
const MAX_EXPORT_BYTES = 100 * 1024 * 1024;
const EXPORT_EXCLUDED_DIRS = new Set([
  '.git',
  'node_modules',
  '.next',
  'dist',
  'build',
  'coverage',
  '.turbo',
  '.cache',
  'target',
  '.venv',
  'venv',
]);

interface ZipEntryLike {
  entryName: string;
  header: { size: number };
  getData: () => Buffer;
}

interface PreparedEntry {
  relativePath: string;
  isDirectory: boolean;
  entry: ZipEntryLike;
}

function normalizeZipEntry(entryName: string): { relativePath: string; isDirectory: boolean } {
  const replaced = entryName.replaceAll('\\', '/');
  const isDirectory = replaced.endsWith('/');
  const withoutTrailing = isDirectory ? replaced.replace(/\/+$/, '') : replaced;
  if (!withoutTrailing) return { relativePath: '', isDirectory: true };
  try {
    return {
      relativePath: normalizeWorkspacePath(withoutTrailing, false),
      isDirectory,
    };
  } catch {
    throw new RunnerError(400, 'ZIP_SLIP', `The ZIP contains an unsafe path: ${entryName}`);
  }
}

export async function importProjectZip(
  workspaceRoot: string,
  projectId: string,
  buffer: Buffer,
): Promise<{ files: number; directories: number; bytes: number }> {
  if (buffer.length === 0) throw new RunnerError(400, 'EMPTY_ZIP', 'The ZIP archive is empty.');
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  return withProjectLock(projectId, async () => {
    let zip: AdmZip;
    try {
      zip = new AdmZip(buffer);
    } catch (error) {
      throw new RunnerError(400, 'INVALID_ZIP', error instanceof Error ? error.message : 'Invalid ZIP archive');
    }
    const rawEntries = zip.getEntries();
    if (rawEntries.length > MAX_ZIP_ENTRIES) {
      throw new RunnerError(413, 'ZIP_TOO_MANY_FILES', 'The ZIP archive contains too many files.');
    }
    let declaredBytes = 0;
    const entries: PreparedEntry[] = [];
    for (const entry of rawEntries) {
      const normalized = normalizeZipEntry(entry.entryName);
      if (!normalized.relativePath) continue;
      const size = entry.header.size;
      if (Number.isFinite(size) && size > 0) declaredBytes += size;
      if (declaredBytes > MAX_UNCOMPRESSED_BYTES) {
        throw new RunnerError(413, 'ZIP_TOO_LARGE', 'The ZIP expands beyond the size limit.');
      }
      entries.push({ ...normalized, entry });
    }

    let files = 0;
    let directories = 0;
    let writtenBytes = 0;
    for (const item of entries) {
      const resolved = await resolveWorkspacePath(projectRoot, item.relativePath, {
        followFinalSymlink: false,
        mustExist: false,
        allowRoot: false,
      });
      if (item.isDirectory) {
        await fs.mkdir(resolved.absolutePath, { recursive: true });
        directories += 1;
        continue;
      }
      let data: Buffer;
      try {
        data = item.entry.getData();
      } catch (error) {
        throw new RunnerError(400, 'INVALID_ZIP', error instanceof Error ? error.message : 'Could not read ZIP entry');
      }
      writtenBytes += data.length;
      if (writtenBytes > MAX_UNCOMPRESSED_BYTES) {
        throw new RunnerError(413, 'ZIP_TOO_LARGE', 'The ZIP expands beyond the size limit.');
      }
      if (await isDirectoryPath(resolved.absolutePath)) {
        throw new RunnerError(409, 'ZIP_CONFLICT', `A folder conflicts with the file ${item.relativePath}.`);
      }
      await fs.mkdir(path.dirname(resolved.absolutePath), { recursive: true });
      await fs.writeFile(resolved.absolutePath, data);
      files += 1;
    }
    await initializeProjectConfig(projectRoot);
    return { files, directories, bytes: writtenBytes };
  });
}

async function isDirectoryPath(absolutePath: string): Promise<boolean> {
  try {
    const stat = await fs.lstat(absolutePath);
    return stat.isDirectory();
  } catch (error) {
    if (isNodeError(error, 'ENOENT')) return false;
    throw error;
  }
}

async function addDirectoryToZip(
  zip: AdmZip,
  absoluteDirectory: string,
  relativeDirectory: string,
  budget: { files: number; bytes: number },
): Promise<void> {
  const names = (await fs.readdir(absoluteDirectory)).sort();
  for (const name of names) {
    const absolutePath = path.join(absoluteDirectory, name);
    const relativePath = relativeDirectory ? `${relativeDirectory}/${name}` : name;
    let stat;
    try {
      stat = await fs.lstat(absolutePath);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) {
      if (EXPORT_EXCLUDED_DIRS.has(name)) continue;
      await addDirectoryToZip(zip, absolutePath, relativePath, budget);
      continue;
    }
    if (!stat.isFile()) continue;
    if (budget.files >= MAX_EXPORT_FILES || budget.bytes + stat.size > MAX_EXPORT_BYTES) {
      throw new RunnerError(413, 'PROJECT_TOO_LARGE', 'The project is too large to export as a ZIP.');
    }
    const data = await fs.readFile(absolutePath);
    zip.addFile(relativePath, data);
    budget.files += 1;
    budget.bytes += data.length;
  }
}

export async function exportProjectZip(
  workspaceRoot: string,
  projectId: string,
): Promise<{ buffer: Buffer; files: number }> {
  const projectRoot = await ensureProjectDirectory(workspaceRoot, validateProjectId(projectId));
  return withProjectLock(projectId, async () => {
    const zip = new AdmZip();
    const budget = { files: 0, bytes: 0 };
    await addDirectoryToZip(zip, projectRoot, '', budget);
    return { buffer: zip.toBuffer(), files: budget.files };
  });
}
