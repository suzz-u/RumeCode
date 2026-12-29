import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  openDatabase,
  projects as projectsTable,
  type DatabaseHandle,
} from '../../packages/database/src/index';
import { LIMITS } from '../../packages/shared/src/constants';
import { projectIgnoreFileUpdateSchema } from '../../packages/shared/src/schemas';
import type { RunnerClient } from '../../apps/api/src/lib/runner-client';
import { ProjectService } from '../../apps/api/src/services/projects';

let handle: DatabaseHandle | null = null;

afterEach(() => {
  handle?.close();
  handle = null;
});

function insertProject(): void {
  handle!.db
    .insert(projectsTable)
    .values({
      id: 'project_ignore',
      name: 'Ignore Test',
      slug: 'ignore-test',
      description: '',
      customInstructions: '',
      defaultModelId: null,
      defaultMode: 'ask',
      createdAt: 1,
      updatedAt: 1,
    })
    .run();
}

describe('project ignore files', () => {
  it('validates the ignore file path and content schema', () => {
    expect(
      projectIgnoreFileUpdateSchema.safeParse({ path: '.gitignore', content: '' })
        .success,
    ).toBe(true);
    expect(
      projectIgnoreFileUpdateSchema.safeParse({
        path: '.rumecodeignore',
        content: 'dist/\n',
      }).success,
    ).toBe(true);
    expect(
      projectIgnoreFileUpdateSchema.safeParse({
        path: '.rumecode/ignore',
        content: '*.log\n',
      }).success,
    ).toBe(true);
    expect(
      projectIgnoreFileUpdateSchema.safeParse({ path: '.env', content: '' }).success,
    ).toBe(false);
    expect(
      projectIgnoreFileUpdateSchema.safeParse({ path: '.gitignore', content: null })
        .success,
    ).toBe(false);
  });

  it('reads missing ignore files as empty and saves through the runner atomically', async () => {
    handle = openDatabase(':memory:');
    insertProject();
    const getFileInfo = vi.fn(async (_projectId: string, input: { path: string }) =>
      input.path === '.gitignore'
        ? {
            path: input.path,
            type: 'file',
            exists: true,
            size: 15,
            modifiedAt: 1,
            mode: 0o644,
          }
        : { path: input.path, type: 'file', exists: false },
    );
    const readFile = vi.fn(async (_projectId: string, input: { path: string }) => ({
      path: input.path,
      content: 'node_modules/\n',
      binary: false,
      size: 15,
      mode: 0o644,
      modifiedAt: 1,
      totalLines: 1,
      startLine: 1,
      endLine: 1,
      truncated: false,
    }));
    const writeFile = vi.fn(
      async (_projectId: string, input: { path: string; content: string }) => ({
        path: input.path,
        created: true,
        size: Buffer.byteLength(input.content, 'utf8'),
        modifiedAt: 2,
      }),
    );
    const service = new ProjectService(handle.db, {
      getFileInfo,
      readFile,
      writeFile,
    } as unknown as RunnerClient);

    const files = await service.getIgnoreFiles('project_ignore');
    expect(files).toEqual([
      { path: '.gitignore', exists: true, content: 'node_modules/\n' },
      { path: '.rumecodeignore', exists: false, content: '' },
      { path: '.rumecode/ignore', exists: false, content: '' },
    ]);
    expect(getFileInfo).toHaveBeenCalledTimes(3);
    expect(readFile).toHaveBeenCalledTimes(1);

    const saved = await service.updateIgnoreFile('project_ignore', {
      path: '.rumecodeignore',
      content: 'dist/\n',
    });
    expect(saved).toEqual({
      path: '.rumecodeignore',
      exists: true,
      content: 'dist/\n',
    });
    expect(writeFile).toHaveBeenCalledWith('project_ignore', {
      path: '.rumecodeignore',
      content: 'dist/\n',
      mode: 'user',
      overwrite: true,
    });

    await expect(
      service.updateIgnoreFile('project_ignore', {
        path: '.gitignore',
        content: 'bad\0content',
      }),
    ).rejects.toThrow('Ignore files cannot contain null bytes.');
    await expect(
      service.updateIgnoreFile('project_ignore', {
        path: '.gitignore',
        content: 'a'.repeat(LIMITS.fileWriteBytes + 1),
      }),
    ).rejects.toThrow('The ignore file exceeds the write size limit.');
    expect(writeFile).toHaveBeenCalledTimes(1);
  });
});
