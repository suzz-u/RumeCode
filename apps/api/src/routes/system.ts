import type { FastifyInstance } from 'fastify';
import { asc } from 'drizzle-orm';
import {
  APP_VERSION,
  settingsUpdateSchema,
  type CheckpointDto,
  type TaskDto,
} from '@rumecode/shared';
import {
  checkpoints as checkpointsTable,
  messages as messagesTable,
  tasks as tasksTable,
  toolCalls as toolCallsTable,
} from '@rumecode/database';
import type { AppContext } from '../context';
import { parseBody, queryString } from '../lib/http';
import { mapMessageRow, mapToolCallRow } from '../services/agent-context';
import { getSettings, updateSettings, validateSettingsTimezone } from '../services/settings';
import {
  parseUsageOffset,
  parseUsageRange,
  usageRecordsToCsv,
  type UsageFilters,
} from '../services/usage';

function mapTask(row: typeof tasksTable.$inferSelect): TaskDto {
  return {
    id: row.id,
    chatId: row.chatId,
    projectId: row.projectId,
    title: row.title,
    description: row.description,
    status: row.status as TaskDto['status'],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapCheckpoint(row: typeof checkpointsTable.$inferSelect): CheckpointDto {
  const rawKind = row.kind;
  const kind = rawKind === 'snapshot' || rawKind === 'changes' ? rawKind : null;
  return {
    id: row.id,
    projectId: row.projectId,
    chatId: row.chatId,
    messageId: row.messageId,
    label: row.label,
    createdAt: row.createdAt,
    restoredAt: row.restoredAt,
    kind,
    fileCount: row.fileCount,
    totalBytes: row.totalBytes,
  };
}

export async function registerSystemRoutes(
  app: FastifyInstance,
  context: AppContext,
): Promise<void> {
  app.get('/api/usage', async (request) => {
    const range = parseUsageRange(queryString(request, 'range'));
    const offset = parseUsageOffset(queryString(request, 'offset'));
    const filters: UsageFilters = {
      projectId: queryString(request, 'projectId'),
      providerId: queryString(request, 'providerId'),
      modelId: queryString(request, 'modelId'),
    };
    return context.usage.dashboard(range, filters, offset);
  });

  app.get('/api/usage/monthly', async () => {
    return context.usage.monthlyUsage();
  });

  app.get('/api/usage/export', async (request, reply) => {
    const range = parseUsageRange(queryString(request, 'range'));
    const offset = parseUsageOffset(queryString(request, 'offset'));
    const format = queryString(request, 'format') === 'json' ? 'json' : 'csv';
    const filters: UsageFilters = {
      projectId: queryString(request, 'projectId'),
      providerId: queryString(request, 'providerId'),
      modelId: queryString(request, 'modelId'),
    };
    const records = context.usage.records(range, filters, offset);
    if (format === 'json') {
      const dashboard = context.usage.dashboard(range, filters, offset);
      await reply
        .header('content-type', 'application/json; charset=utf-8')
        .header('content-disposition', 'attachment; filename="rumecode-usage.json"')
        .header('cache-control', 'no-store')
        .send(JSON.stringify({ exportedAt: Date.now(), dashboard, records }, null, 2));
      return;
    }
    const csv = usageRecordsToCsv(records);
    await reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', 'attachment; filename="rumecode-usage.csv"')
      .header('cache-control', 'no-store')
      .send(csv);
  });

  app.get('/api/settings', async () => getSettings(context.db));

  app.get(
    '/api/updates/check',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request) => {
      const forceValue = queryString(request, 'force');
      const force = forceValue === '1' || forceValue === 'true';
      return context.updates.check({ force });
    },
  );

  app.post(
    '/api/updates/apply',
    { config: { rateLimit: { max: 3, timeWindow: '1 minute' } } },
    async () => context.updates.apply(),
  );

  app.patch('/api/settings', async (request) => {
    const input = parseBody(request, settingsUpdateSchema);
    validateSettingsTimezone(input);
    if (input.defaultModelId) context.models.get(input.defaultModelId);
    if (input.defaultFallbackModelId) context.models.get(input.defaultFallbackModelId);
    return updateSettings(context.db, input);
  });

  app.get('/api/data/export', async (_request, reply) => {
    const messageRows = context.db
      .select()
      .from(messagesTable)
      .orderBy(asc(messagesTable.createdAt))
      .all();
    const toolRows = context.db
      .select()
      .from(toolCallsTable)
      .orderBy(asc(toolCallsTable.createdAt))
      .all();
    const taskRows = context.db.select().from(tasksTable).all();
    const checkpointRows = context.db.select().from(checkpointsTable).all();
    const exported = {
      format: 'rumecode-export',
      version: APP_VERSION,
      exportedAt: Date.now(),
      settings: getSettings(context.db),
      providers: context.providers.list(),
      models: context.models.list(),
      projects: context.projects.list(),
      chats: context.chats.list({ limit: 10_000 }),
      messages: messageRows.map(mapMessageRow),
      toolCalls: toolRows.map(mapToolCallRow),
      tasks: taskRows.map(mapTask),
      checkpoints: checkpointRows.map(mapCheckpoint),
      usage: context.usage.records('all'),
    };
    await reply
      .header('content-type', 'application/json; charset=utf-8')
      .header('content-disposition', 'attachment; filename="rumecode-export.json"')
      .header('cache-control', 'no-store')
      .send(JSON.stringify(exported, null, 2));
  });
}
