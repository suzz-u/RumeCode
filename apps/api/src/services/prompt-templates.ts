import { asc, eq } from 'drizzle-orm';
import { createId, type PromptTemplateDto } from '@rumecode/shared';
import { promptTemplates as promptTemplatesTable, type RumeDatabase } from '@rumecode/database';
import { notFound } from '../lib/errors';

type PromptTemplateRow = typeof promptTemplatesTable.$inferSelect;

function toDto(row: PromptTemplateRow): PromptTemplateDto {
  return {
    id: row.id,
    name: row.name,
    content: row.content,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class PromptTemplateService {
  constructor(private readonly db: RumeDatabase) {}

  list(): PromptTemplateDto[] {
    return this.db
      .select()
      .from(promptTemplatesTable)
      .orderBy(asc(promptTemplatesTable.name))
      .all()
      .map(toDto);
  }

  create(input: { name: string; content: string }): PromptTemplateDto {
    const now = Date.now();
    const id = createId('prompt');
    this.db
      .insert(promptTemplatesTable)
      .values({
        id,
        name: input.name.trim(),
        content: input.content.trim(),
        createdAt: now,
        updatedAt: now,
      })
      .run();
    return toDto(
      this.db.select().from(promptTemplatesTable).where(eq(promptTemplatesTable.id, id)).get()!,
    );
  }

  delete(id: string): void {
    const row = this.db
      .select({ id: promptTemplatesTable.id })
      .from(promptTemplatesTable)
      .where(eq(promptTemplatesTable.id, id))
      .get();
    if (!row) throw notFound('PROMPT_TEMPLATE_NOT_FOUND', 'Prompt template was not found.');
    this.db.delete(promptTemplatesTable).where(eq(promptTemplatesTable.id, id)).run();
  }
}
