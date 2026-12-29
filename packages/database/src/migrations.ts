export interface Migration {
  id: string;
  sql: string;
}

export const migrations: Migration[] = [
  {
    id: '0001_initial',
    sql: `
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY NOT NULL,
  username TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS users_username_unique ON users (username);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  user_agent TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS sessions_token_hash_unique ON sessions (token_hash);
CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON sessions (user_id);
CREATE INDEX IF NOT EXISTS sessions_expires_at_idx ON sessions (expires_at);
CREATE TABLE IF NOT EXISTS providers (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  preset TEXT NOT NULL,
  adapter TEXT NOT NULL,
  base_url TEXT NOT NULL,
  api_key_encrypted TEXT,
  custom_headers_encrypted TEXT,
  proxy_url TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  api_key_last4 TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS models (
  id TEXT PRIMARY KEY NOT NULL,
  provider_id TEXT NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  model_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  context_window INTEGER NOT NULL,
  max_output_tokens INTEGER NOT NULL,
  temperature REAL NOT NULL,
  top_p REAL NOT NULL,
  timeout_ms INTEGER NOT NULL,
  max_retries INTEGER NOT NULL,
  streaming INTEGER NOT NULL DEFAULT 1,
  reasoning_effort TEXT,
  tool_calling INTEGER NOT NULL DEFAULT 1,
  vision INTEGER NOT NULL DEFAULT 0,
  input_price_per_million REAL NOT NULL DEFAULT 0,
  output_price_per_million REAL NOT NULL DEFAULT 0,
  fallback_model_id TEXT,
  is_favorite INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS models_provider_model_unique ON models (provider_id, model_id);
CREATE INDEX IF NOT EXISTS models_provider_id_idx ON models (provider_id);
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  custom_instructions TEXT NOT NULL DEFAULT '',
  default_model_id TEXT REFERENCES models(id) ON DELETE SET NULL,
  default_mode TEXT NOT NULL DEFAULT 'ask',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS projects_slug_unique ON projects (slug);
CREATE TABLE IF NOT EXISTS project_settings (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (project_id, key)
);
CREATE TABLE IF NOT EXISTS chats (
  id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'ask',
  model_id TEXT REFERENCES models(id) ON DELETE SET NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  parent_id TEXT,
  summary TEXT,
  summary_through_message_id TEXT,
  status TEXT NOT NULL DEFAULT 'idle',
  error_code TEXT,
  error_message TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS chats_project_id_idx ON chats (project_id);
CREATE INDEX IF NOT EXISTS chats_updated_at_idx ON chats (updated_at);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY NOT NULL,
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  reasoning TEXT,
  tool_calls_json TEXT,
  tool_call_id TEXT,
  name TEXT,
  status TEXT NOT NULL DEFAULT 'complete',
  model_db_id TEXT,
  provider_name TEXT,
  prompt_tokens INTEGER,
  completion_tokens INTEGER,
  cached_tokens INTEGER,
  cost_usd REAL,
  duration_ms INTEGER,
  ttft_ms INTEGER,
  finish_reason TEXT,
  error_code TEXT,
  error_message TEXT,
  attachments_json TEXT,
  context_json TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_chat_created_idx ON messages (chat_id, created_at);
CREATE INDEX IF NOT EXISTS messages_tool_call_id_idx ON messages (tool_call_id);
CREATE TABLE IF NOT EXISTS tool_calls (
  id TEXT PRIMARY KEY NOT NULL,
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  tool_call_id TEXT NOT NULL,
  name TEXT NOT NULL,
  arguments_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending',
  result TEXT,
  error TEXT,
  exit_code INTEGER,
  duration_ms INTEGER,
  checkpoint_id TEXT,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  completed_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS tool_calls_chat_tool_call_unique ON tool_calls (chat_id, tool_call_id);
CREATE INDEX IF NOT EXISTS tool_calls_chat_status_idx ON tool_calls (chat_id, status);
CREATE INDEX IF NOT EXISTS tool_calls_message_id_idx ON tool_calls (message_id);
CREATE TABLE IF NOT EXISTS agent_runs (
  id TEXT PRIMARY KEY NOT NULL,
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'running',
  steps INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  consecutive_errors INTEGER NOT NULL DEFAULT 0,
  active_ms INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER NOT NULL,
  segment_started_at INTEGER,
  finished_at INTEGER,
  error_code TEXT,
  error_message TEXT
);
CREATE INDEX IF NOT EXISTS agent_runs_chat_started_idx ON agent_runs (chat_id, started_at);
CREATE INDEX IF NOT EXISTS agent_runs_status_idx ON agent_runs (status);
CREATE TABLE IF NOT EXISTS usage_records (
  id TEXT PRIMARY KEY NOT NULL,
  chat_id TEXT REFERENCES chats(id) ON DELETE SET NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  agent_run_id TEXT REFERENCES agent_runs(id) ON DELETE SET NULL,
  provider_id TEXT REFERENCES providers(id) ON DELETE SET NULL,
  model_db_id TEXT REFERENCES models(id) ON DELETE SET NULL,
  provider_name TEXT NOT NULL DEFAULT '',
  model_name TEXT NOT NULL DEFAULT '',
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cached_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  estimated INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  ttft_ms INTEGER,
  generation_ms INTEGER,
  tokens_per_sec REAL,
  status TEXT NOT NULL DEFAULT 'success',
  error_code TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS usage_created_at_idx ON usage_records (created_at);
CREATE INDEX IF NOT EXISTS usage_project_created_idx ON usage_records (project_id, created_at);
CREATE INDEX IF NOT EXISTS usage_provider_created_idx ON usage_records (provider_id, created_at);
CREATE INDEX IF NOT EXISTS usage_model_created_idx ON usage_records (model_db_id, created_at);
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY NOT NULL,
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS tasks_chat_idx ON tasks (chat_id);
CREATE INDEX IF NOT EXISTS tasks_project_idx ON tasks (project_id);
CREATE TABLE IF NOT EXISTS checkpoints (
  id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  chat_id TEXT REFERENCES chats(id) ON DELETE SET NULL,
  message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
  label TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  restored_at INTEGER
);
CREATE INDEX IF NOT EXISTS checkpoints_project_created_idx ON checkpoints (project_id, created_at);
CREATE INDEX IF NOT EXISTS checkpoints_chat_created_idx ON checkpoints (chat_id, created_at);
`.trim(),
  },
  {
    id: '0002_checkpoint_snapshots',
    sql: `
ALTER TABLE checkpoints ADD COLUMN kind TEXT;
ALTER TABLE checkpoints ADD COLUMN file_count INTEGER;
ALTER TABLE checkpoints ADD COLUMN total_bytes INTEGER;
`.trim(),
  },
  {
    id: '0003_chat_cost_limit',
    sql: 'ALTER TABLE chats ADD COLUMN max_cost_usd REAL;',
  },
  {
    id: '0004_prompt_templates',
    sql: `
CREATE TABLE IF NOT EXISTS prompt_templates (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS prompt_templates_name_idx ON prompt_templates (name);
`.trim(),
  },
];
