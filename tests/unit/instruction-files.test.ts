import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  openDatabase,
  projects as projectsTable,
  type DatabaseHandle,
} from '../../packages/database/src/index';
import { LIMITS } from '../../packages/shared/src/constants';
import { projectInstructionFileUpdateSchema } from '../../packages/shared/src/schemas';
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
      id: 'project_instructions',
      name: 'Instructions Test',
      slug: 'instructions-test',
      description: '',
      customInstructions: '',
      defaultModelId: null,
      defaultMode: 'ask',
      createdAt: 1,
      updatedAt: 1,
    })
    .run();
}

describe('project instruction files', () => {
  it('validates the instruction file path and content schema', () => {
    expect(
      projectInstructionFileUpdateSchema.safeParse({
        path: 'AGENTS.md',
        content: '# Agents\n',
      }).success,
    ).toBe(true);
    expect(
      projectInstructionFileUpdateSchema.safeParse({
        path: '.rumecode/instructions.md',
        content: '',
      }).success,
    ).toBe(true);
    expect(
      projectInstructionFileUpdateSchema.safeParse({
        path: 'README.md',
        content: '',
      }).success,
    ).toBe(false);
    expect(
      projectInstructionFileUpdateSchema.safeParse({
        path: 'AGENTS.md',
        content: null,
      }).success,
    ).toBe(false);
  });

  it('reads missing instruction files as empty and saves through the runner', async () => {
    handle = openDatabase(':memory:');
    insertProject();
    const getFileInfo = vi.fn(async (_projectId: string, input: { path: string }) =>
      input.path === 'AGENTS.md'
        ? {
            path: input.path,
            type: 'file',
            exists: true,
            size: 9,
            modifiedAt: 1,
            mode: 0o644,
          }
        : { path: input.path, type: 'file', exists: false },
    );
    const readFile = vi.fn(async (_projectId: string, input: { path: string }) => ({
      path: input.path,
      content: '# Agents\n',
      binary: false,
      size: 9,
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

    const files = await service.getInstructionFiles('project_instructions');
    expect(files).toEqual([
      { path: 'AGENTS.md', exists: true, content: '# Agents\n' },
      { path: '.rumecode/instructions.md', exists: false, content: '' },
    ]);
    expect(getFileInfo).toHaveBeenCalledTimes(2);
    expect(readFile).toHaveBeenCalledTimes(1);

    const saved = await service.updateInstructionFile('project_instructions', {
      path: '.rumecode/instructions.md',
      content: 'Always run tests.\n',
    });
    expect(saved).toEqual({
      path: '.rumecode/instructions.md',
      exists: true,
      content: 'Always run tests.\n',
    });
    expect(writeFile).toHaveBeenCalledWith('project_instructions', {
      path: '.rumecode/instructions.md',
      content: 'Always run tests.\n',
      mode: 'user',
      overwrite: true,
    });

    await expect(
      service.updateInstructionFile('project_instructions', {
        path: 'AGENTS.md',
        content: 'bad\0content',
      }),
    ).rejects.toThrow('Instruction files cannot contain null bytes.');
    await expect(
      service.updateInstructionFile('project_instructions', {
        path: 'AGENTS.md',
        content: 'a'.repeat(LIMITS.fileWriteBytes + 1),
      }),
    ).rejects.toThrow('The instruction file exceeds the write size limit.');
    expect(writeFile).toHaveBeenCalledTimes(1);
  });
});
