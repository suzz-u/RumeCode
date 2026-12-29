import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, type DatabaseHandle } from '../../packages/database/src/index';
import { PromptTemplateService } from '../../apps/api/src/services/prompt-templates';
import {
  gitRestoreFileSchema,
  promptTemplateCreateSchema,
  providerModelImportSchema,
} from '../../packages/shared/src/index';

let handle: DatabaseHandle | null = null;

afterEach(() => {
  handle?.close();
  handle = null;
});

describe('prompt templates', () => {
  it('creates, lists and deletes saved templates', () => {
    handle = openDatabase(':memory:');
    const service = new PromptTemplateService(handle.db);

    expect(service.list()).toEqual([]);

    const created = service.create({
      name: '  Code review  ',
      content: '  Review this diff carefully.  ',
    });
    expect(created.name).toBe('Code review');
    expect(created.content).toBe('Review this diff carefully.');
    expect(service.list().map((template) => template.id)).toEqual([created.id]);

    service.delete(created.id);
    expect(service.list()).toEqual([]);
    expect(() => service.delete(created.id)).toThrowError('Prompt template was not found.');
  });

  it('validates template input and rejects blank values', () => {
    const parsed = promptTemplateCreateSchema.parse({
      name: '  Explain  ',
      content: '  Explain this function.  ',
    });
    expect(parsed).toEqual({ name: 'Explain', content: 'Explain this function.' });
    expect(
      promptTemplateCreateSchema.safeParse({ name: '   ', content: 'text' }).success,
    ).toBe(false);
    expect(
      promptTemplateCreateSchema.safeParse({ name: 'Name', content: '   ' }).success,
    ).toBe(false);
    expect(
      promptTemplateCreateSchema.safeParse({
        name: 'x'.repeat(101),
        content: 'text',
      }).success,
    ).toBe(false);
  });
});

describe('provider model import and git restore schemas', () => {
  it('accepts optional model selections', () => {
    expect(providerModelImportSchema.parse({})).toEqual({});
    expect(providerModelImportSchema.parse({ modelIds: ['model-a'] })).toEqual({
      modelIds: ['model-a'],
    });
    expect(
      providerModelImportSchema.safeParse({ modelIds: [''] }).success,
    ).toBe(false);
  });

  it('requires a ref and a relative file path', () => {
    expect(gitRestoreFileSchema.parse({ ref: 'abc123', path: 'src/app.ts' })).toEqual({
      ref: 'abc123',
      path: 'src/app.ts',
    });
    expect(gitRestoreFileSchema.safeParse({ ref: '', path: 'src/app.ts' }).success).toBe(false);
    expect(gitRestoreFileSchema.safeParse({ ref: 'abc123', path: '' }).success).toBe(false);
  });
});
