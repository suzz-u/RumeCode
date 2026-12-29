# Configuration

All configuration is optional. Compose supplies safe defaults; `.env.example`
documents the variables used by Compose.

## Compose variables (`.env`)

| Variable | Default | Description |
| --- | --- | --- |
| `RUMECODE_PORT` | `18080` | Host port published for the Web UI |
| `RUMECODE_LOG_LEVEL` | `info` | `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent` |
| `RUMECODE_COOKIE_SECURE` | `false` | Send session cookies only over HTTPS; set `true` when served over HTTPS |
| `RUMECODE_TRUST_PROXY` | `false` | Trust `X-Forwarded-*` headers from a reverse proxy |
| `RUMECODE_SESSION_DAYS` | `30` | Session lifetime in days |
| `RUMECODE_WEB_ORIGIN` | `http://localhost:18080` | First-party origin used for CSRF/origin checks |
| `RUMECODE_UPDATE_REPOSITORY` | `suzz-u/RumeCode` | Public GitHub `owner/name` used for the in-app update check |
| `TZ` | `UTC` | Timezone for containers and default display |

## Application variables

These can be set in the environment of the individual process or service.

### API

| Variable | Default | Description |
| --- | --- | --- |
| `RUMECODE_API_PORT` | `18081` | API listen port |
| `RUMECODE_API_HOST` | `0.0.0.0` | API listen address |
| `RUMECODE_DATA_DIR` | `./data` | Base directory for data files in local runs |
| `RUMECODE_DB_PATH` | `$RUMECODE_DATA_DIR/rumecode.db` | SQLite database file |
| `RUMECODE_MASTER_KEY_PATH` | `$RUMECODE_DATA_DIR/secrets/master.key` | AES-256-GCM master key file |
| `RUMECODE_RUNNER_TOKEN_PATH` | `$RUMECODE_DATA_DIR/runner-token` | Shared runner token file |
| `RUMECODE_RUNNER_URL` | `http://127.0.0.1:18082` | Internal runner URL |
| `RUMECODE_WEB_ORIGIN` | `http://localhost:18080` | Allowed first-party Web origin |
| `RUMECODE_COOKIE_SECURE` | `false` | Mark session cookies `Secure` |
| `RUMECODE_TRUST_PROXY` | `false` | Trust proxy headers |
| `RUMECODE_SESSION_DAYS` | `30` | Session lifetime in days |
| `RUMECODE_UPLOAD_DIR` | `$RUMECODE_DATA_DIR/uploads` | Upload working directory |
| `RUMECODE_UPDATE_REPOSITORY` | `suzz-u/RumeCode` | Public GitHub `owner/name` for update checks |
| `RUMECODE_LOG_LEVEL` | `info` | Log level |

### Runner

| Variable | Default | Description |
| --- | --- | --- |
| `RUMECODE_RUNNER_PORT` | `18082` | Runner listen port |
| `RUMECODE_RUNNER_HOST` | `0.0.0.0` | Runner listen address |
| `RUMECODE_WORKSPACE_ROOT` | `$RUMECODE_DATA_DIR/workspaces` | Root directory holding project workspaces |
| `RUMECODE_RUNNER_SECRET_FILE` | `$RUMECODE_RUNNER_TOKEN_PATH` or `$RUMECODE_DATA_DIR/runner-token` | Service token file the runner waits for |
| `RUMECODE_TERMINAL_SHELL` | `/bin/bash` | Default shell for terminals |
| `RUMECODE_MAX_TERMINAL_SESSIONS` | `6` | Maximum concurrent terminal sessions |
| `RUMECODE_LOG_LEVEL` | `info` | Log level |

### Web

| Variable | Default | Description |
| --- | --- | --- |
| `RUMECODE_WEB_PORT` | `18080` | Web server listen port |
| `HOSTNAME` | `0.0.0.0` | Web server listen address |
| `RUMECODE_API_INTERNAL_URL` | `http://127.0.0.1:18081` | API URL used by the `/api/*` and `/ws/*` proxy |

## In-app settings

Most behavior is configured in **Settings** and stored on the server:

- **General** — workspace name, interface language, AI response language, timezone,
  date format, startup screen and automatic saving of settings changes. The account
  card changes the administrator password (current, new and confirmation fields), lists
  active sessions with the current session marked, signs out individual sessions, and
  can sign out all other sessions while keeping this one signed in.
- **Appearance** — theme (dark by default), accent color, font family, UI font size,
  animations and density.
- **AI providers** — add and edit providers, test connections, discover models and
  configure custom headers and proxies.
- **Models** — add/edit models, favorites, default and fallback model selection,
  context window, output limits, sampling, streaming, tool calling, image input and
  per-million-token pricing.
- **Agent** — default mode, default and fallback models, maximum steps, runtime,
  token and cost budgets, a monthly cost budget with 80% warning and 100% limit-reached
  alerts, consecutive error limit, repeated-call threshold, automatic summarization and
  retries.
- **Permissions** — read files, create/edit files, delete files, run commands, git
  add/commit, update tasks, network commands and restore checkpoints can be set to
  Allow, Ask or Deny. Deleting files, push/history-rewriting commands and guarded
  actions in Auto mode still require explicit approval.
- **Editor** — font size, tab size, word wrap and minimap.
- **Terminal** — font size, shell path and scrollback lines.
- **Data** — export application data (without API keys), clear browser cache
  preferences and reset the panel layout.
- **About** — version, repository, license, changelog, server logs and sign out.

Project permissions are edited in the workspace under **Project info → Permissions** and
stored in `.rumecode/permissions.json` (saved atomically through the runner). Project
settings can only make the global permission policy stricter; options looser than the
global setting are disabled with an explanation, each operation can be returned to
inherit, and the effective decision is shown for every operation.

## Reverse proxy and HTTPS

Only the Web port needs to be exposed. When placing a reverse proxy in front of
RumeCode:

- Use HTTPS and set `RUMECODE_COOKIE_SECURE=true`.
- Set `RUMECODE_TRUST_PROXY=true` only if the proxy sets `X-Forwarded-*` headers.
- Set `RUMECODE_WEB_ORIGIN` to the exact public origin (scheme, host and port).
- Forward WebSocket upgrades for `/ws/*` and disable response buffering for SSE
  (`/api/chats/:id/events`).
- Do not expose the API (`18081`) or runner (`18082`) ports directly.
