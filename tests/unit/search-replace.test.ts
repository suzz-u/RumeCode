import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  previewReplaceContent,
  replaceContent,
} from '../../apps/runner/src/search';

const temporaryDirectories: string[] = [];

async function createWorkspace(): Promise<{
  workspaceRoot: string;
  projectId: string;
  projectRoot: string;
}> {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'rumecode-replace-'));
  temporaryDirectories.push(workspaceRoot);
  const projectId = 'project1';
  const projectRoot = path.join(workspaceRoot, 'projects', projectId);
  await fs.mkdir(path.join(projectRoot, 'src'), { recursive: true });
  await fs.mkdir(path.join(projectRoot, 'node_modules'), { recursive: true });
  await fs.writeFile(path.join(projectRoot, 'src', 'a.txt'), 'foo one\nFOO two\nbar foo\n');
  await fs.writeFile(path.join(projectRoot, 'src', 'b.txt'), 'no match here\n');
  await fs.writeFile(path.join(projectRoot, 'binary.bin'), Buffer.from([0, 102, 111, 111]));
  await fs.writeFile(path.join(projectRoot, 'node_modules', 'ignored.txt'), 'foo ignored\n');
  return { workspaceRoot, projectId, projectRoot };
}

afterEach(async () => {
  while (temporaryDirectories.length > 0) {
    const directory = temporaryDirectories.pop();
    if (directory) await fs.rm(directory, { recursive: true, force: true });
  }
});

describe('search and replace', () => {
  it('previews grouped before/after lines and skips binary and ignored files', async () => {
    const { workspaceRoot, projectId } = await createWorkspace();
    const preview = await previewReplaceContent(workspaceRoot, projectId, {
      pattern: 'foo',
      replacement: 'baz',
      regex: false,
      caseSensitive: false,
      mode: 'user',
    });

    expect(preview.fileCount).toBe(1);
    expect(preview.matchCount).toBe(3);
    expect(preview.truncated).toBe(false);
    expect(preview.files).toEqual([
      {
        path: 'src/a.txt',
        matchCount: 3,
        lines: [
          { line: 1, before: 'foo one', after: 'baz one' },
          { line: 2, before: 'FOO two', after: 'baz two' },
          { line: 3, before: 'bar foo', after: 'bar baz' },
        ],
      },
    ]);
  });

  it('rewrites matching files atomically and reports counts', async () => {
    const { workspaceRoot, projectId, projectRoot } = await createWorkspace();
    const result = await replaceContent(workspaceRoot, projectId, {
      pattern: 'foo',
      replacement: 'baz',
      regex: false,
      caseSensitive: false,
      mode: 'user',
    });

    expect(result).toEqual({
      replacedFiles: 1,
      replacements: 3,
      replacedPaths: ['src/a.txt'],
      failures: [],
      truncated: false,
    });
    expect(await fs.readFile(path.join(projectRoot, 'src', 'a.txt'), 'utf8')).toBe(
      'baz one\nbaz two\nbar baz\n',
    );
    expect(
      await fs.readFile(path.join(projectRoot, 'node_modules', 'ignored.txt'), 'utf8'),
    ).toBe('foo ignored\n');
    expect(
      (await fs.readFile(path.join(projectRoot, 'binary.bin'))).toString('hex'),
    ).toBe('00666f6f');
  });

  it('honors case sensitivity, regular expressions and capture replacements', async () => {
    const { workspaceRoot, projectId } = await createWorkspace();
    const sensitive = await previewReplaceContent(workspaceRoot, projectId, {
      pattern: 'foo',
      replacement: 'x',
      regex: false,
      caseSensitive: true,
      mode: 'user',
    });
    expect(sensitive.matchCount).toBe(2);

    const second = await createWorkspace();
    const target = path.join(second.projectRoot, 'src', 'digits.txt');
    await fs.writeFile(target, 'a1 b2\n');
    const regex = await replaceContent(
      second.workspaceRoot,
      second.projectId,
      {
        pattern: '([a-z])(\\d)',
        replacement: '$2$1',
        regex: true,
        caseSensitive: true,
        mode: 'user',
      },
    );
    expect(regex.replacedFiles).toBe(1);
    expect(await fs.readFile(target, 'utf8')).toBe('1a 2b\n');
  });

  it('handles empty replacements and zero-length regex matches', async () => {
    const { workspaceRoot, projectId, projectRoot } = await createWorkspace();
    const removal = await replaceContent(workspaceRoot, projectId, {
      pattern: 'foo',
      replacement: '',
      regex: false,
      caseSensitive: false,
      mode: 'user',
    });
    expect(removal.replacements).toBe(3);
    expect(await fs.readFile(path.join(projectRoot, 'src', 'a.txt'), 'utf8')).toBe(
      ' one\n two\nbar \n',
    );

    const { workspaceRoot: root2, projectId: id2, projectRoot: projectRoot2 } =
      await createWorkspace();
    const anchored = path.join(projectRoot2, 'src', 'lines.txt');
    await fs.writeFile(anchored, 'a\nb');
    const prefix = await replaceContent(root2, id2, {
      pattern: '^',
      replacement: '>',
      regex: true,
      caseSensitive: true,
      mode: 'user',
    });
    expect(prefix.failures).toEqual([]);
    expect(await fs.readFile(anchored, 'utf8')).toBe('>a\n>b');
  });

  it('reports files that exceed the write size limit without rewriting them', async () => {
    const { workspaceRoot, projectId, projectRoot } = await createWorkspace();
    const large = path.join(projectRoot, 'src', 'large.txt');
    const original = 'x'.repeat(300_000);
    await fs.writeFile(large, original);
    const result = await replaceContent(workspaceRoot, projectId, {
      pattern: 'x',
      replacement: 'xxxx',
      regex: false,
      caseSensitive: true,
      mode: 'user',
    });
    expect(result.replacedFiles).toBe(0);
    expect(result.replacedPaths).toEqual([]);
    expect(result.failures).toEqual([
      {
        path: 'src/large.txt',
        code: 'FILE_TOO_LARGE',
        message: expect.stringContaining('write limit'),
      },
    ]);
    expect(await fs.readFile(large, 'utf8')).toBe(original);
  });
});
