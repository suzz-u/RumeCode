import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createCheckpointSnapshot,
  previewCheckpoint,
  restoreCheckpoint,
} from '../../apps/runner/src/checkpoints';
import { writeFile } from '../../apps/runner/src/file-write';

const temporaryDirectories: string[] = [];

async function createWorkspace(): Promise<{ workspaceRoot: string; projectId: string; projectRoot: string }> {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'rumecode-checkpoint-'));
  temporaryDirectories.push(workspaceRoot);
  const projectId = 'project1';
  const projectRoot = path.join(workspaceRoot, 'projects', projectId);
  await fs.mkdir(path.join(projectRoot, 'src'), { recursive: true });
  await fs.mkdir(path.join(projectRoot, 'node_modules'), { recursive: true });
  await fs.writeFile(path.join(projectRoot, 'a.txt'), 'hello');
  await fs.writeFile(path.join(projectRoot, 'src', 'b.txt'), 'world');
  await fs.writeFile(path.join(projectRoot, 'node_modules', 'ignored.txt'), 'ignored');
  await fs.writeFile(path.join(projectRoot, '.env'), 'SECRET=1');
  return { workspaceRoot, projectId, projectRoot };
}

afterEach(async () => {
  while (temporaryDirectories.length > 0) {
    const directory = temporaryDirectories.pop();
    if (directory) await fs.rm(directory, { recursive: true, force: true });
  }
});

describe('manual checkpoint snapshots', () => {
  it('snapshots editable files and preserves user edits on restore', async () => {
    const { workspaceRoot, projectId, projectRoot } = await createWorkspace();
    const snapshot = await createCheckpointSnapshot(workspaceRoot, projectId, 'manual1');
    expect(snapshot.fileCount).toBe(2);
    expect(snapshot.totalBytes).toBe(10);

    await writeFile(workspaceRoot, projectId, {
      path: 'a.txt',
      content: 'AI changed',
      mode: 'ai',
      overwrite: true,
    });
    await writeFile(workspaceRoot, projectId, {
      path: 'src/b.txt',
      content: 'user changed',
      mode: 'user',
      overwrite: true,
    });
    await writeFile(workspaceRoot, projectId, {
      path: 'extra.txt',
      content: 'AI extra',
      mode: 'ai',
      overwrite: false,
    });
    await writeFile(workspaceRoot, projectId, {
      path: 'mine.txt',
      content: 'my notes',
      mode: 'user',
      overwrite: false,
    });

    const preview = await previewCheckpoint(workspaceRoot, projectId, 'manual1');
    expect(preview.kind).toBe('snapshot');
    expect(preview.hasChanges).toBe(true);
    expect(preview.filesToRestore).toBe(2);
    expect(
      preview.files.map((file) => [file.path, file.change, file.conflict]),
    ).toEqual([
      ['a.txt', 'modified', false],
      ['extra.txt', 'added', false],
      ['mine.txt', 'added', true],
      ['src/b.txt', 'modified', true],
    ]);
    expect(preview.conflicts.map((conflict) => conflict.path).sort()).toEqual([
      'mine.txt',
      'src/b.txt',
    ]);

    const result = await restoreCheckpoint(workspaceRoot, projectId, 'manual1');
    expect(result.restoredFiles).toBe(2);
    expect(result.conflicts.map((conflict) => conflict.path).sort()).toEqual([
      'mine.txt',
      'src/b.txt',
    ]);
    expect(await fs.readFile(path.join(projectRoot, 'a.txt'), 'utf8')).toBe('hello');
    expect(await fs.readFile(path.join(projectRoot, 'src', 'b.txt'), 'utf8')).toBe('user changed');
    expect(await fs.readFile(path.join(projectRoot, 'mine.txt'), 'utf8')).toBe('my notes');
    expect(await fs.readFile(path.join(projectRoot, '.env'), 'utf8')).toBe('SECRET=1');
    expect(
      await fs.readFile(path.join(projectRoot, 'node_modules', 'ignored.txt'), 'utf8'),
    ).toBe('ignored');
    await expect(fs.stat(path.join(projectRoot, 'extra.txt'))).rejects.toThrow();
  });

  it('restores only the selected paths and reports conflicts among them', async () => {
    const { workspaceRoot, projectId, projectRoot } = await createWorkspace();
    await createCheckpointSnapshot(workspaceRoot, projectId, 'manual2');

    await writeFile(workspaceRoot, projectId, {
      path: 'a.txt',
      content: 'AI changed',
      mode: 'ai',
      overwrite: true,
    });
    await writeFile(workspaceRoot, projectId, {
      path: 'src/b.txt',
      content: 'user changed',
      mode: 'user',
      overwrite: true,
    });
    await writeFile(workspaceRoot, projectId, {
      path: 'extra.txt',
      content: 'AI extra',
      mode: 'ai',
      overwrite: false,
    });

    const onlyExtra = await restoreCheckpoint(workspaceRoot, projectId, 'manual2', {
      paths: ['extra.txt'],
    });
    expect(onlyExtra.restoredFiles).toBe(1);
    expect(onlyExtra.conflicts).toEqual([]);
    expect(await fs.readFile(path.join(projectRoot, 'a.txt'), 'utf8')).toBe('AI changed');
    expect(await fs.readFile(path.join(projectRoot, 'src', 'b.txt'), 'utf8')).toBe(
      'user changed',
    );
    await expect(fs.stat(path.join(projectRoot, 'extra.txt'))).rejects.toThrow();

    const mixed = await restoreCheckpoint(workspaceRoot, projectId, 'manual2', {
      paths: ['a.txt', 'src/b.txt'],
    });
    expect(mixed.restoredFiles).toBe(1);
    expect(mixed.conflicts.map((conflict) => conflict.path)).toEqual(['src/b.txt']);
    expect(await fs.readFile(path.join(projectRoot, 'a.txt'), 'utf8')).toBe('hello');
    expect(await fs.readFile(path.join(projectRoot, 'src', 'b.txt'), 'utf8')).toBe(
      'user changed',
    );
  });
});
