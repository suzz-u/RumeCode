# RumeCode Progress

Status of the `v0.1.0-alpha` implementation. This file records what is actually in the
repository, what has been verified, and what is still missing. It is updated as the
project is built and tested.

## Current verification status

- **Source implementation:** written in this workspace.
- **Build / typecheck / lint / tests:** **not yet run here.** This workspace has no shell,
  so `pnpm install`, `pnpm typecheck`, `pnpm build`, `pnpm lint` and `pnpm test` have not
  been executed and their results are unknown.
- **Lockfile:** `pnpm-lock.yaml` has not been generated yet. Dockerfiles use
  `pnpm install --no-frozen-lockfile` until the lockfile is committed.
- **Docker Compose:** not built or started yet. The `v0.1.0-alpha` acceptance scenario
  (setup wizard → provider → project → AI builds a ToDo app) has **not** been executed.
- **Portable edition:** the launcher, updater, portable builder and update check API/UI
  are written, but the scripts have **not** been run here and no portable archive has
  been built yet. CI includes syntax and staging checks for the portable scripts.
- **Screenshots:** none yet; only add real screenshots after running the app.

## Implemented

### Monorepo and tooling

- [x] pnpm workspace with `apps/web`, `apps/api`, `apps/runner` and `packages/*`
- [x] Shared strict TypeScript config, ESLint flat config, Prettier, Vitest config
- [x] Unit tests for shared utilities, permission evaluation, SSE parsing, agent budget
      and i18n catalog parity
- [x] GitHub Actions workflow for install, typecheck, lint, tests and build
- [x] GitHub Actions Docker smoke job (Compose build, `/health` and setup status checks)
- [x] GitHub Actions Release workflow (builds the Web UI and publishes portable archives
      with `SHA256SUMS.txt` on `v*` tags)
- [x] Portable script checks in CI (syntax check, updater version compare smoke test and
      portable staging build)
- [x] Dockerfiles for API, runner and web; `compose.yaml` with volume ownership init,
      healthchecks, resource limits, read-only root filesystems and only Web published
      on port `18080`

### Shared packages

- [x] `@rumecode/shared`: constants/limits, DTO and stream event types, provider presets
      (DeepSeek, OpenAI, OpenAI-compatible, OpenRouter, OpenKodo, Malibu, Anthropic,
      Google Gemini, Groq, Mistral, xAI, Alibaba, SiliconFlow, Together, Fireworks,
      Ollama, LM Studio, custom), Zod request schemas, token/cost helpers
- [x] `@rumecode/config`: environment loaders for API, runner and web with safe defaults
- [x] `@rumecode/security`: AES-256-GCM encryption, Argon2id password hashing, secret
      redaction, path/symlink containment helpers
- [x] `@rumecode/database`: Drizzle SQLite schema and embedded initial migration
      (settings, users, sessions, providers, models, projects, project settings, chats,
      messages, tool calls, agent runs, usage records, tasks, checkpoints)
- [x] `@rumecode/permissions`: default and restrictive policy merging, project
      `.rumecode/permissions.json` parsing, Ask/Plan/Agent/Auto evaluation and guarded
      command detection
- [x] `@rumecode/tools`: tool JSON schemas and mode filtering across filesystem,
      terminal, git, development, task and documentation tools
- [x] `@rumecode/providers`: OpenAI-compatible Chat Completions, Anthropic Messages and
      Gemini adapters; streaming aggregation; tool-call assembly; model discovery;
      retry only before content was emitted; quota adapters for OpenKodo, DeepSeek and
      OpenRouter
- [x] `@rumecode/agent`: system/summary/title prompts, token estimation, context fitting
      with tool-call grouping, repeated-call and budget checks
- [x] `@rumecode/i18n`: English and Japanese catalogs with typed message keys
- [x] `@rumecode/ui`: shadcn-style Radix/Tailwind primitives

### Runner

- [x] Token-authenticated internal Fastify service with sandbox availability check
- [x] Project workspaces with validated IDs and `.rumecode` defaults
- [x] Ignore handling plus mandatory secret filtering (`.env*`, keys, credentials,
      `.ssh`, cloud credential files)
- [x] File tree, text/binary read, raw download, multi-file read, info, atomic write,
      binary upload, exact-match edit, delete, move, copy, mkdir and multi-file patches
- [x] Filename and content search with result limits and ignore filtering
- [x] Dependency detection and command detection
- [x] Sandboxed commands through `bubblewrap` with timeout, stop, output cap, process
      groups and clean environment; fails with `SANDBOX_UNAVAILABLE` when `bwrap` is
      missing (no host fallback)
- [x] Sandboxed terminals through `node-pty` + `bubblewrap` over WebSocket
- [x] Git status/diff/log/show/add/unstage/commit/branch/init/clone (no push)
- [x] ZIP import with Zip Slip, entry and size checks; ZIP export
- [x] Checkpoint snapshots and conflict-preserving restore (skips user-modified files)

### API

- [x] Fastify app with Argon2id login, cookie sessions, login/setup rate limits,
      origin/CSRF checks, security headers and error shapes
- [x] First-run setup status, provider connection test, atomic setup transaction
- [x] Encrypted provider CRUD, draft/saved connection tests, model discovery, quotas
- [x] Model CRUD, favorites, defaults and fallback validation
- [x] Project CRUD, clone, ZIP import, favorite, permissions/instructions context
- [x] File, search, dependency, git, checkpoint and ZIP routes proxied through runner
- [x] Chat CRUD, messages with `@file`/`@folder`/`@git`/`@terminal`/`@selection`
      context, stop/resume/regenerate, duplicates/branches, export
- [x] Persistent agent loop: tools, approvals, checkpoints, context summarization,
      budget/time/error/loop limits, automatic retries before output, usage records
- [x] SSE chat events with replay ring, usage dashboard/export and full data export
- [x] Authenticated terminal WebSocket proxy
- [x] Update check service (`GET /api/updates/check`) using GitHub Releases with an
      8 second timeout, 10 minute success cache, rate limiting and honest error results
      (no download or installation from the API)

### Web UI

- [x] Next.js app with custom Node server proxying `/api/*` and `/ws/*` to the API
- [x] Setup wizard and login screen
- [x] Resizable desktop workspace, responsive mobile drawers, persisted layout
- [x] Chat view with streaming, reasoning, tool cards, approvals, tasks and usage
- [x] Composer with mentions, slash commands, file/image attachments and selection context
- [x] Chat list (search, favorites, pin/rename/duplicate/branch/export/delete)
- [x] Projects panel (create, clone, ZIP import via button or drag/drop, favorites)
- [x] File explorer (tree, search, upload, download, create, rename, move, copy, delete)
- [x] Git panel (init, branch, stage/unstage, commit, history, diff panel)
- [x] Monaco editor tabs/drafts/save, preview panel, tasks, project info, checkpoints
- [x] Bottom panel: terminals, command output, problems, debug console, client logs
- [x] Status bar: model, API state, SSE reconnect, branch, tokens, context, speed,
      TTFT, elapsed, cost
- [x] Settings dialog: General, Appearance, AI providers, Models, Agent, Permissions,
      Editor, Terminal, Data, About (autosave, export, cache clearing, sign out)
- [x] About → App updates card: current version, check for updates, release notes,
      release files, and update instructions for Docker, portable and source editions
- [x] Usage dialog: range/filters, tiles, daily chart, breakdowns, recent requests,
      CSV/JSON export and provider limit states
- [x] English/Japanese UI, dark default with light/system themes, local fonts
- [x] Dark default and persisted theme/font/density/panel preferences

### Portable edition and updates

- [x] `portable/start.mjs` — dependency-free launcher that installs missing dependencies
      on first run, picks free ports (API/runner bound to `127.0.0.1`), starts API,
      runner and Web UI, writes logs into the data directory, opens the browser, checks
      for updates in the background and shuts all services down together
- [x] `portable/start.sh` / `portable/start.cmd` wrappers with optional bundled Node
      runtime support (`node/bin/node`, `node/node.exe`)
- [x] `portable/update.mjs` — GitHub release check, version comparison, portable archive
      selection, SHA-256 verification against `SHA256SUMS.txt` when present, archive
      extraction, version/manifest validation and safe replacement that preserves `data/`
- [x] `scripts/build-portable.mjs` — builds the portable staging folder and
      `rumecode-portable.tar.gz` / `rumecode-portable.zip` / `SHA256SUMS.txt`
- [x] Shared version comparison helpers (`@rumecode/shared` `version.ts`) with unit tests
- [x] `portable/README.md`, `docs/en/portable.md` and `docs/ja/portable.md`

### Repository files

- [x] `README.md` (Japanese), `README.en.md` (English), `LICENSE` (MIT), `CHANGELOG.md`
- [x] `ARCHITECTURE.md`, `SECURITY.md`, `CONTRIBUTING.md`, `AGENTS.md`, `ROADMAP.md`
- [x] `docs/en` and `docs/ja` guides (setup, configuration, providers, security, portable)
- [x] `examples` acceptance prompt
- [x] `.env.example`, `.gitignore`, `.dockerignore`, `.prettierrc.json`
- [x] `.github/workflows/ci.yml`, `.github/workflows/release.yml` and a bug report
      issue template

## Known limitations and gaps (v0.1.0-alpha)

- `pnpm-lock.yaml` is not committed yet; Docker builds use `--no-frozen-lockfile`.
- No tests or build results have been observed yet. Typecheck/build/lint errors may still
  exist; fix them before tagging a release.
- Playwright E2E tests/configuration do not exist yet, although the root `test:e2e`
  script is present.
- No screenshots yet.
- Monaco is loaded from jsDelivr (`cdn.jsdelivr.net/npm/monaco-editor@0.58.0/min/vs`), so
  the editor is not fully offline/self-hosted yet.
- Manual checkpoints (tool and API) create a marker only; restoring a manual checkpoint
  returns `CHECKPOINT_EMPTY` because no pre-operation snapshot exists. Automatic
  checkpoints before AI file-mutating tools are real snapshots.
- Automatic checkpoints cover file-mutating tools only, not shell commands or git
  mutations. Terminal/copy/file edits made by the user are preserved on restore.
- `/compact` is informational only; a real manual compact endpoint is not implemented.
- `/redo` reports unavailable; `undo` restores the latest checkpoint.
- No AI-generated commit messages and no push button (push intentionally stays manual).
- Provider quota/limit data is only available for OpenKodo, DeepSeek and OpenRouter;
  other providers show "Unavailable for this provider".
- Terminal WebSocket has no automatic client reconnect; chat SSE reconnects automatically.
- Preview panel is an inline file preview; the Web preview panel opens an arbitrary URL
  in an iframe. Dev-server ports are not published automatically by `compose.yaml`.
- Project-level permissions UI does not exist; `.rumecode/permissions.json` can only
  tighten effective permissions and is read from disk.
- No GitHub repository has been created or pushed from this workspace; workflows run
  after the code is pushed to GitHub.
- The bubblewrap sandbox requires Linux user namespaces; Compose grants
  `seccomp:unconfined` to the runner so `bwrap` can create namespaces inside Docker.
  If the host blocks unprivileged user namespaces, commands fail with
  `SANDBOX_UNAVAILABLE` instead of running on the host.
- Portable edition scripts have not been executed yet in this workspace. The portable
  builder's `.zip` output needs `zip` on Unix or `tar.exe` on Windows (the Release
  workflow installs `zip`); `.tar.gz` is always produced when `tar` is available.
- The portable edition requires Node.js 22.12+ on the host and network access on first
  run for `pnpm install` (pnpm, Corepack or npx is used). There is no bundled Node
  runtime in the archives yet, although the launchers already prefer `node/` when
  present.
- Portable command and terminal execution needs Linux with `bubblewrap`. On macOS and
  Windows those features return `SANDBOX_UNAVAILABLE` (no host fallback); use Docker
  Compose with Linux containers for full execution there.
- Update checks only work against a public GitHub repository (no token is sent). No
  release has been published yet, so the default `suzz-u/RumeCode` repository will
  report "no published release found" until the first tagged release is created.
- In-app update checks never download or install anything. Updating a packaged
  portable release requires stopping RumeCode and running `start.sh --update` /
  `start.cmd --update`; source checkouts and Docker use `git pull`. The updater keeps
  `data/` and warns (rather than failing) when a release has no `SHA256SUMS.txt`.
- The Release workflow and portable updater have not been tested end-to-end with two
  real GitHub releases yet.

## Next steps

1. Run `pnpm install` on a machine with a shell and commit the generated lockfile.
2. Run and fix `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm build`.
3. Update the Dockerfiles to use `--frozen-lockfile` once the lockfile exists.
4. Build and start with `docker compose up -d --build`, then run the setup wizard and
   complete the acceptance scenario: add a BYOK provider → create a project → ask the
   agent to build a working ToDo app → use the preview/terminal → verify restore.
5. Verify `bubblewrap` works inside the runner container; capture real screenshots.
6. Test the portable launcher from a source checkout (`node portable/start.mjs`,
   `node portable/start.mjs --check-update`), then build and test a portable archive
   (`node scripts/build-portable.mjs`) on Linux, macOS and Windows, including the
   first-run install and the `--update` flow against two real releases.
7. Add Playwright E2E coverage for setup/login, project creation, file editing and chat.
8. Address the limitations above (real manual compact/redo, manual checkpoint snapshots,
   reconnectable terminals, project permission UI, self-hosted Monaco, push UI).
9. Publish docs/screenshots and cut the `v0.1.0-alpha` release (tag `v0.1.0-alpha`) so
   the Release workflow publishes the first portable archives and the in-app update
   check can find a release.
