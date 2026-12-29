# Architecture

RumeCode is a pnpm workspace with three runnable apps and a set of shared TypeScript
packages. The browser talks only to the Web app. The Web app proxies HTTP and WebSocket
traffic to an internal API, and the API orchestrates a separate runner service that owns
project files and sandboxed execution.

```
Browser
  │  HTTP + SSE + WebSocket
  ▼
apps/web  (Next.js UI + custom Node proxy server, :18080)
  │  /api/*  /ws/*
  ▼
apps/api  (Fastify, auth, SQLite, agent loop, SSE replay, :18081)
  │  internal HTTP + WebSocket with service token
  ▼
apps/runner  (Fastify, files, git, commands, terminals, checkpoints, :18082)
  │  bubblewrap / node-pty
  ▼
Project workspace (/workspace/<projectId>)
```

## Apps

### `apps/web`

- Next.js App Router (React 19, TypeScript, Tailwind CSS 4) with a custom
  `server.mjs` based on the Next Node server.
- `server.mjs` proxies `/api/*` HTTP requests and `/ws/*` WebSocket upgrades to
  `RUMECODE_API_INTERNAL_URL`, so the browser only needs the single published Web port.
- The UI is organized around a persisted Zustand UI store (`rumecode-ui`):
  - Left: chats, projects, search, favorites, files, git.
  - Center: chat with streaming messages, approvals, tasks and the composer.
  - Right: code editor (Monaco), preview, diff, tasks, Web preview, project info.
  - Bottom: terminals, command output, problems, debug console, client logs.
  - Status bar: model, API/SSE health, branch, tokens, context, speed, TTFT, elapsed,
    estimated cost, layout toggles.
- Server state uses TanStack Query. Chat updates arrive through `EventSource` and are
  merged into the cached `ChatDetailsDto` (`lib/chat-stream.ts`), with usage and log
  state in a live Zustand store.
- Setup and login screens are localized with the shared `@rumecode/i18n` catalogs.
  Settings apply theme, font, density, motion and accent in `lib/theme.ts`.

### `apps/api`

- Fastify with cookie sessions, CORS/origin enforcement, CSRF checks, rate limiting and
  a consistent `{ error: { code, message, details?, providerCode?, providerStatus?,
  retryable? } }` shape.
- On startup it ensures the AES master key (`RUMECODE_MASTER_KEY_PATH`) and the shared
  runner token (`RUMECODE_RUNNER_TOKEN_PATH`) exist. It does not depend on the runner
  being up to start; the Web UI reports the API as connected while the runner is
  contacted only for project operations.
- SQLite via Drizzle ORM with an embedded initial migration. Main tables: settings,
  users, sessions, providers, models, projects, project_settings, chats, messages,
  tool_calls, agent_runs, usage_records, tasks and checkpoints.
- Services:
  - `auth` — setup status, Argon2id login, sessions, login rate limits.
  - `settings` — typed settings load/update with timezone validation.
  - `providers` — encrypted provider CRUD, draft and saved connection tests, model
    discovery, quota reads and redacted provider errors.
  - `models` — model CRUD, fallback validation, default/favorite management and runtime
    resolution (chat model → project default → global default, plus fallback).
  - `projects` — CRUD, clone/ZIP import, `.rumecode` context and restrictive permission
    overlays.
  - `chats` — chat/message CRUD, context mentions, attachments, send/stop/resume,
    regeneration, duplicates, export and title heuristics.
  - `agent-runner` — the persistent agent loop (see below).
  - `tool-executor` and `tool-schemas` — validates tool arguments, calls the runner,
    records tool calls, formats results, creates/restores checkpoints and updates tasks.
  - `usage` — usage records, dashboard aggregation in the configured timezone,
    breakdowns, CSV/JSON export and model cost calculation.
  - `updates` — GitHub Releases update check for the latest release of
    `RUMECODE_UPDATE_REPOSITORY`, with an in-memory cache, timeouts and rate-limited
    routes; the portable-only apply route runs the packaged updater and schedules a
    launcher restart, while Docker and source installs return update instructions.
  - `prompt-templates` — saved prompt templates stored in the `prompt_templates` table.
  - `setup` — atomic first-run transaction (admin, optional provider and model,
    settings).
- Routes are grouped into `public`, `providers`, `projects`, `prompt-templates`, `chats`
  and `system`, plus an authenticated WebSocket proxy for terminals.
- `ChatEventBus` is an in-memory event bus with a bounded replay ring per chat. SSE
  clients reconnect with `Last-Event-ID` (or `?lastEventId=`) to replay missed events.

### `apps/runner`

- Fastify service authenticated with the `x-rumecode-runner-token` header. It waits
  for the token file, verifies sandbox availability at startup and exposes `/health`.
- Owns the project filesystem under `RUMECODE_WORKSPACE_ROOT`. Project IDs are validated
  before use; every path goes through containment checks that reject `..`, absolute
  paths and symlink escapes.
- Provides file tree/read/write/edit/delete/move/copy/mkdir/patch, search, dependency
  and command detection, Git operations, ZIP import/export and checkpoints.
- Default project files: `.rumecode/config.json`, `instructions.md`, `permissions.json`
  and `ignore`.
- Commands and terminals run under `bubblewrap`:
  - `--ro-bind / /` makes the host root read-only inside the namespace.
  - The current project directory is bind-mounted at `/workspace`; other projects are
    not visible.
  - `/runner-secret` and `/secrets` are masked, `/tmp` is a tmpfs, and the process runs
    as an unprivileged user in new user, PID, IPC and UTS namespaces.
  - If `bwrap` is missing or cannot create namespaces, command/terminal endpoints return
    `SANDBOX_UNAVAILABLE`; there is no host fallback.

## Packages

| Package | Responsibility |
| --- | --- |
| `@rumecode/shared` | Constants/limits, DTOs, stream events, provider presets, Zod schemas, cost/token utilities, version comparison |
| `@rumecode/config` | Environment variable parsing for API, runner and web |
| `@rumecode/security` | AES-256-GCM encryption, Argon2id hashing, secret redaction, path containment |
| `@rumecode/database` | Drizzle SQLite schema, embedded migration and database handle |
| `@rumecode/permissions` | Permission keys, restrictive merge, project file parsing, tool evaluation |
| `@rumecode/tools` | Tool definitions and JSON schemas, mode-based filtering |
| `@rumecode/providers` | OpenAI-compatible, Anthropic and Gemini streaming adapters, SSE parsing, retries, quota adapters |
| `@rumecode/agent` | System/summary/title prompts, token estimation, context fitting, loop and budget checks |
| `@rumecode/i18n` | English/Japanese catalogs and typed translator |
| `@rumecode/ui` | Radix/Tailwind UI primitives |

Workspace packages export TypeScript source directly (`exports: "./src/index.ts"`). The
API and runner execute TypeScript with `tsx`; Next.js transpiles the UI, i18n and shared
packages.

## Agent loop

1. `POST /api/chats/:id/messages` validates the message, attachments and context
   mentions, resolves the effective model (chat → project → settings, with optional
   fallback) and creates an `agent_runs` row. The request returns `202` with message/run
   IDs; work continues in the background.
2. `AgentRunner` builds the provider message list from persisted messages after the
   summary boundary, expands project instructions (`AGENTS.md`,
   `.rumecode/instructions.md`), adds mode/security instructions and fits the context to
   the model window (summarizing when configured, otherwise trimming).
3. It streams the provider response, emitting `chat.status`, `message.created`,
   `message.delta`, `message.reasoning_delta`, `message.completed`, `run.usage` and
   `run.error` events.
4. When the model requests tools, each call is evaluated by `@rumecode/permissions` and
   the chat/project/effective policy:
   - Allowed calls run through the runner (`tool-executor`), with output truncation and
     a checkpoint created before file-mutating tools.
   - Calls needing approval are stored as `pending_approval`; the run pauses, emits
     `tool.approval_required` / `chat.status`, and resumes from the API approval
     endpoints.
   - Denied calls are recorded as errors shown to the model.
5. The loop continues until the model returns a final response or a limit is hit
   (steps, runtime, token/cost budget, consecutive errors, repeated identical tool
   calls). Errors before any output are retried when the model allows it.
6. Usage is recorded per provider call with measured or estimated flags; the dashboard
   keeps measured and estimated requests distinct.

## Portable edition and updates

- `portable/start.mjs` is a dependency-free Node supervisor. It resolves either a
  source checkout (`../` from `portable/`) or a packaged release (`portable.json` plus
  `app/`), installs dependencies into `app/` (or the checkout) when missing, picks free
  ports, starts the API and runner bound to `127.0.0.1`, starts the Web UI on
  `127.0.0.1` (or `--host`), writes logs into the data directory, opens the browser,
  runs a cached background update check and stops all child process groups together.
- Packaged releases keep `data/` next to `app/`; source checkouts keep `portable-data/`
  at the repository root. Neither touches state outside that folder.
- `portable/update.mjs` checks GitHub Releases, downloads the portable archive,
  verifies `SHA256SUMS.txt` when present, validates `portable.json` and swaps
  application files while preserving `data/` and any bundled `node/` runtime.
- `scripts/build-portable.mjs` assembles `rumecode-portable/` plus
  `rumecode-portable.tar.gz`, `rumecode-portable.zip` and `SHA256SUMS.txt`. The
  Release workflow runs it on version tags and attaches the files to the GitHub
  Release; the API update check (`/api/updates/check`) and Settings → About read the
  same release metadata.

## Security boundaries

- The browser never receives plaintext API keys, custom header values or the master key.
- All runner endpoints require the service token; the browser cannot call the runner
  directly (its port is not published in Compose).
- File tools see only project-contained paths and exclude mandatory secret patterns.
- Sandboxed commands have no network namespace isolation in the alpha; they share the
  runner container's network, while file access is limited by the mount namespace and
  read-only root bind.
- ZIP imports are checked for traversal, symlink entries, entry count and uncompressed
  size before extraction.
- Automatic checkpoints record before/after states for each AI file-mutating tool.
  Manual checkpoints save a full snapshot of editable project files in the runner's
  checkpoint state directory, along with a log of paths changed through file UI
  operations after the snapshot. Restore previews and reports conflicts, skipping paths
  the user changed after a manual snapshot while reverting or removing drifted AI files.
