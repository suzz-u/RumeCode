# Changelog

All notable changes to RumeCode are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this
project adheres to [Semantic Versioning](https://semver.org/).

## [0.1.0-alpha] - 2025

First public alpha. The core self-hosted coding agent is implemented; see
[PROGRESS.md](PROGRESS.md) for verification status and known gaps.

### Added

- Monorepo with Next.js Web UI (`apps/web`), Fastify API (`apps/api`), sandboxed runner
  (`apps/runner`) and shared packages (`shared`, `config`, `security`, `database`,
  `permissions`, `tools`, `providers`, `agent`, `i18n`, `ui`).
- One-command Docker Compose deployment with only the Web UI published on port `18080`,
  internal API (`18081`) and runner (`18082`), persistent volumes, healthchecks and
  volume ownership initialization.
- First-run setup wizard: language, administrator account (Argon2id), theme, provider
  preset/base URL/API key, connection test, model selection or manual entry and
  workspace naming.
- BYOK providers with presets for DeepSeek, OpenAI, OpenRouter, Anthropic, Google Gemini,
  Groq, Mistral, xAI, Alibaba Cloud Model Studio, SiliconFlow, Together AI, Fireworks AI,
  OpenKodo, Malibu, Ollama, LM Studio, OpenAI-compatible endpoints and custom APIs.
  Model discovery, quota checks for OpenKodo/DeepSeek/OpenRouter, and manual models.
- Persistent agent loop with tool calling, Ask/Plan/Agent/Auto modes, per-tool approval
  prompts, automatic checkpoints before file-mutating tools, conversation
  summarization, budget/time/loop/error limits, retries before emitted output, usage
  recording and SSE event replay.
- Project workspace tools: file tree/read/write/edit/delete/move/copy/mkdir/upload,
  multi-file patches, filename and content search, dependency and command detection,
  Git status/diff/log/show/add/unstage/commit/branch/init/clone, ZIP import/export and
  checkpoints.
- Runner sandbox using `bubblewrap` for commands and `node-pty` terminals; refuses to
  fall back to the host when isolation is unavailable. Secret files are always hidden
  from AI tools.
- Web workspace: resizable desktop panels and mobile drawers, Monaco editor tabs and
  drafts, previews (image/PDF/HTML/Markdown/text), diff viewer, tasks, project info,
  file explorer, Git panel, terminals, command output, problems, debug console, client
  logs and Web URL preview.
- Chat experience with streaming text/reasoning, attachments, mentions
  (`@file`, `@folder`, `@git`, `@terminal`, `@selection`), slash commands, chat list
  search/favorites/pin/duplicate/branch/export and approval controls.
- Settings dialog (General, Appearance, AI providers, Models, Agent, Permissions,
  Editor, Terminal, Data, About) with automatic saving, data export, browser cache
  clearing and layout reset.
- Usage dashboard with range tabs, filters, stat tiles, daily chart, per-model,
  per-provider and per-project breakdowns, recent requests, CSV/JSON export and
  provider limit panels.
- English and Japanese UI, dark default theme with light/system options, locally
  bundled fonts.
- Portable edition (no Docker): `portable/start.mjs` launcher with `start.sh` /
  `start.cmd` wrappers, first-run dependency installation, local data folder, free-port
  selection, log files and clear sandbox availability reporting.
- App update support: shared version comparison helpers, `GET /api/updates/check`
  (GitHub Releases with caching and rate limiting), Settings → About update card with
  release notes, assets and per-edition update instructions, and a portable updater
  (`--check-update` / `--update`) that verifies `SHA256SUMS.txt` when present and keeps
  the data folder.
- Portable builder (`scripts/build-portable.mjs`) and Release workflow that publishes
  `rumecode-portable.tar.gz`, `rumecode-portable.zip` and `SHA256SUMS.txt` for tags.
- Documentation (English and Japanese READMEs and guides, including a portable and
  updates guide), architecture, security, contribution and roadmap documents, unit
  tests (including version comparison) and GitHub Actions CI with portable script checks
  and a Docker Compose smoke job.

### Security

- AES-256-GCM encryption for provider API keys and custom header values; API keys are
  never returned to the browser or included in data exports.
- Argon2id password hashing, HTTP-only session cookies, SHA-256 session hashes, rate
  limits for login and setup, first-party origin/CSRF checks and optional secure
  cookies/trusted proxy mode.
- API ↔ runner authentication with a shared generated service token.
- Path and symlink containment for project files, Zip Slip and zip-bomb checks, and
  size limits on uploads, reads, search and command output.

### Known limitations

- `pnpm-lock.yaml` is not committed yet; Docker builds use `--no-frozen-lockfile`.
- No build, lint, typecheck or test results have been recorded yet in this workspace.
- Manual checkpoints create markers only; automatic checkpoints are real snapshots.
- `/compact` is informational and `/redo` is unavailable.
- No push button or AI commit-message generation.
- Provider limits are only available for OpenKodo, DeepSeek and OpenRouter.
- Monaco is loaded from jsDelivr.
- Terminal WebSockets do not auto-reconnect.
- No Playwright E2E tests yet.
- Portable archives need Node.js 22.12+ on the host and network access on first run; no
  bundled Node runtime is included yet.
- Command and terminal execution in the portable edition requires Linux `bubblewrap`;
  macOS and Windows report `SANDBOX_UNAVAILABLE` unless run through Docker.
- Update checks require a public GitHub repository; releases have not been published
  yet, and portable self-updating only replaces packaged portable installs.
