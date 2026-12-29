import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

export const users = sqliteTable(
  'users',
  {
    id: text('id').primaryKey(),
    username: text('username').notNull(),
    passwordHash: text('password_hash').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [uniqueIndex('users_username_unique').on(table.username)],
);

export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: integer('expires_at').notNull(),
    createdAt: integer('created_at').notNull(),
    lastSeenAt: integer('last_seen_at').notNull(),
    userAgent: text('user_agent'),
  },
  (table) => [
    uniqueIndex('sessions_token_hash_unique').on(table.tokenHash),
    index('sessions_user_id_idx').on(table.userId),
    index('sessions_expires_at_idx').on(table.expiresAt),
  ],
);

export const providers = sqliteTable('providers', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  preset: text('preset').notNull(),
  adapter: text('adapter').notNull(),
  baseUrl: text('base_url').notNull(),
  apiKeyEncrypted: text('api_key_encrypted'),
  customHeadersEncrypted: text('custom_headers_encrypted'),
  proxyUrl: text('proxy_url'),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  apiKeyLast4: text('api_key_last4'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const models = sqliteTable(
  'models',
  {
    id: text('id').primaryKey(),
    providerId: text('provider_id')
      .notNull()
      .references(() => providers.id, { onDelete: 'cascade' }),
    modelId: text('model_id').notNull(),
    displayName: text('display_name').notNull(),
    contextWindow: integer('context_window').notNull(),
    maxOutputTokens: integer('max_output_tokens').notNull(),
    temperature: real('temperature').notNull(),
    topP: real('top_p').notNull(),
    timeoutMs: integer('timeout_ms').notNull(),
    maxRetries: integer('max_retries').notNull(),
    streaming: integer('streaming', { mode: 'boolean' }).notNull().default(true),
    reasoningEffort: text('reasoning_effort'),
    toolCalling: integer('tool_calling', { mode: 'boolean' }).notNull().default(true),
    vision: integer('vision', { mode: 'boolean' }).notNull().default(false),
    inputPricePerMillion: real('input_price_per_million').notNull().default(0),
    outputPricePerMillion: real('output_price_per_million').notNull().default(0),
    fallbackModelId: text('fallback_model_id'),
    isFavorite: integer('is_favorite', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('models_provider_model_unique').on(table.providerId, table.modelId),
    index('models_provider_id_idx').on(table.providerId),
  ],
);

export const projects = sqliteTable(
  'projects',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    description: text('description').notNull().default(''),
    customInstructions: text('custom_instructions').notNull().default(''),
    defaultModelId: text('default_model_id').references(() => models.id, { onDelete: 'set null' }),
    defaultMode: text('default_mode').notNull().default('ask'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [uniqueIndex('projects_slug_unique').on(table.slug)],
);

export const projectSettings = sqliteTable(
  'project_settings',
  {
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    value: text('value').notNull(),
  },
  (table) => [primaryKey({ columns: [table.projectId, table.key] })],
);

export const chats = sqliteTable(
  'chats',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    mode: text('mode').notNull().default('ask'),
    modelId: text('model_id').references(() => models.id, { onDelete: 'set null' }),
    maxCostUsd: real('max_cost_usd'),
    pinned: integer('pinned', { mode: 'boolean' }).notNull().default(false),
    parentId: text('parent_id'),
    summary: text('summary'),
    summaryThroughMessageId: text('summary_through_message_id'),
    status: text('status').notNull().default('idle'),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('chats_project_id_idx').on(table.projectId),
    index('chats_updated_at_idx').on(table.updatedAt),
  ],
);

export const messages = sqliteTable(
  'messages',
  {
    id: text('id').primaryKey(),
    chatId: text('chat_id')
      .notNull()
      .references(() => chats.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    content: text('content').notNull().default(''),
    reasoning: text('reasoning'),
    toolCallsJson: text('tool_calls_json'),
    toolCallId: text('tool_call_id'),
    name: text('name'),
    status: text('status').notNull().default('complete'),
    modelDbId: text('model_db_id'),
    providerName: text('provider_name'),
    promptTokens: integer('prompt_tokens'),
    completionTokens: integer('completion_tokens'),
    cachedTokens: integer('cached_tokens'),
    costUsd: real('cost_usd'),
    durationMs: integer('duration_ms'),
    ttftMs: integer('ttft_ms'),
    finishReason: text('finish_reason'),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    attachmentsJson: text('attachments_json'),
    contextJson: text('context_json'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    index('messages_chat_created_idx').on(table.chatId, table.createdAt),
    index('messages_tool_call_id_idx').on(table.toolCallId),
  ],
);

export const toolCalls = sqliteTable(
  'tool_calls',
  {
    id: text('id').primaryKey(),
    chatId: text('chat_id')
      .notNull()
      .references(() => chats.id, { onDelete: 'cascade' }),
    messageId: text('message_id')
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    toolCallId: text('tool_call_id').notNull(),
    name: text('name').notNull(),
    argumentsJson: text('arguments_json').notNull().default('{}'),
    status: text('status').notNull().default('pending'),
    result: text('result'),
    error: text('error'),
    exitCode: integer('exit_code'),
    durationMs: integer('duration_ms'),
    checkpointId: text('checkpoint_id'),
    createdAt: integer('created_at').notNull(),
    startedAt: integer('started_at'),
    completedAt: integer('completed_at'),
  },
  (table) => [
    uniqueIndex('tool_calls_chat_tool_call_unique').on(table.chatId, table.toolCallId),
    index('tool_calls_chat_status_idx').on(table.chatId, table.status),
    index('tool_calls_message_id_idx').on(table.messageId),
  ],
);

export const agentRuns = sqliteTable(
  'agent_runs',
  {
    id: text('id').primaryKey(),
    chatId: text('chat_id')
      .notNull()
      .references(() => chats.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('running'),
    steps: integer('steps').notNull().default(0),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    costUsd: real('cost_usd').notNull().default(0),
    consecutiveErrors: integer('consecutive_errors').notNull().default(0),
    activeMs: integer('active_ms').notNull().default(0),
    startedAt: integer('started_at').notNull(),
    segmentStartedAt: integer('segment_started_at'),
    finishedAt: integer('finished_at'),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
  },
  (table) => [
    index('agent_runs_chat_started_idx').on(table.chatId, table.startedAt),
    index('agent_runs_status_idx').on(table.status),
  ],
);

export const usageRecords = sqliteTable(
  'usage_records',
  {
    id: text('id').primaryKey(),
    chatId: text('chat_id').references(() => chats.id, { onDelete: 'set null' }),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
    agentRunId: text('agent_run_id').references(() => agentRuns.id, { onDelete: 'set null' }),
    providerId: text('provider_id').references(() => providers.id, { onDelete: 'set null' }),
    modelDbId: text('model_db_id').references(() => models.id, { onDelete: 'set null' }),
    providerName: text('provider_name').notNull().default(''),
    modelName: text('model_name').notNull().default(''),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    cachedTokens: integer('cached_tokens').notNull().default(0),
    costUsd: real('cost_usd').notNull().default(0),
    estimated: integer('estimated', { mode: 'boolean' }).notNull().default(false),
    durationMs: integer('duration_ms').notNull().default(0),
    ttftMs: integer('ttft_ms'),
    generationMs: integer('generation_ms'),
    tokensPerSec: real('tokens_per_sec'),
    status: text('status').notNull().default('success'),
    errorCode: text('error_code'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    index('usage_created_at_idx').on(table.createdAt),
    index('usage_project_created_idx').on(table.projectId, table.createdAt),
    index('usage_provider_created_idx').on(table.providerId, table.createdAt),
    index('usage_model_created_idx').on(table.modelDbId, table.createdAt),
  ],
);

export const tasks = sqliteTable(
  'tasks',
  {
    id: text('id').primaryKey(),
    chatId: text('chat_id')
      .notNull()
      .references(() => chats.id, { onDelete: 'cascade' }),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    status: text('status').notNull().default('pending'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('tasks_chat_idx').on(table.chatId),
    index('tasks_project_idx').on(table.projectId),
  ],
);

export const checkpoints = sqliteTable(
  'checkpoints',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    chatId: text('chat_id').references(() => chats.id, { onDelete: 'set null' }),
    messageId: text('message_id').references(() => messages.id, { onDelete: 'set null' }),
    label: text('label').notNull(),
    createdAt: integer('created_at').notNull(),
    restoredAt: integer('restored_at'),
    kind: text('kind'),
    fileCount: integer('file_count'),
    totalBytes: integer('total_bytes'),
  },
  (table) => [
    index('checkpoints_project_created_idx').on(table.projectId, table.createdAt),
    index('checkpoints_chat_created_idx').on(table.chatId, table.createdAt),
  ],
);

export const promptTemplates = sqliteTable(
  'prompt_templates',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    content: text('content').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [index('prompt_templates_name_idx').on(table.name)],
);

export const databaseSchema = {
  settings,
  users,
  sessions,
  providers,
  models,
  projects,
  projectSettings,
  chats,
  messages,
  toolCalls,
  agentRuns,
  usageRecords,
  tasks,
  checkpoints,
  promptTemplates,
};

export type DatabaseSchema = typeof databaseSchema;
