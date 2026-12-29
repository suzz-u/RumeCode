# Changelog

All notable changes to RumeCode are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this
project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Command palette (`Mod+K`, Ctrl+K, or the Command button in the sidebar and mobile
  header): search actions, settings sections, chats, projects and files in the active
  project; navigate with arrow keys, run with Enter and close with Esc. `/` now opens
  sidebar chat search, and the keyboard shortcuts dialog lists both shortcuts.
- Prompt templates: save reusable prompts in the composer dialog (SQLite migration
  `0004_prompt_templates`, `GET/POST /api/prompt-templates`, `DELETE
  /api/prompt-templates/:id`), search and insert them into the message box without
  sending automatically, and delete templates with confirmation.
- Agent run history: `GET /api/projects/:id/agent-runs` lists recent runs across a
  project's chats with status, duration, cost, tool-call count and errors, openable
  from Project info.
- Git restore from commit: the Git panel history list opens a dialog that lists files
  changed by a commit, previews the diff between that version and the working file
  (`GET /api/projects/:id/git/commit-files` and `GET /api/projects/:id/git/commit-file`
  through the runner, including deleted files from the parent commit), and restores
  the selected file into the worktree with `POST /api/projects/:id/git/restore-file`.
- Provider model auto-detect and bulk add: Models settings has an "Auto-detect models"
  dialog and provider connection tests let you select discovered models and add them
  in one request (`POST /api/providers/:id/models/import`), skipping existing models
  and optionally creating/importing while saving a provider.
- Additional UI languages: Simplified Chinese (`zh-CN`) and Korean (`ko`) alongside
  English and Japanese, with locale-aware number/date formatting, AI response language
  selection, multilingual setup wizard language cards and partial translations that
  fall back to English for untranslated keys.
- Automatic update notification banner at startup (and periodically) when GitHub
  Releases has a newer version, dismissible per version with a release notes link,
  and an "Update now" button for the portable edition.
- One-click in-app updates for the portable edition: Settings → About and the update
  banner install the release with `POST /api/updates/apply`; the launcher restarts all
  services automatically after the update and the page reloads when the API is back.
  Docker and source editions show their update commands, and updater errors show the
  actual reason.
- Setup wizard improvements: all four languages, mismatch/more localized errors,
  AI response language options for every locale, automatic sign-in after setup and an
  optional "create your first project" step that opens it immediately.
- Tests for prompt template storage/validation, new request schemas, update apply
  errors and locale helpers.
- Restricted license notice in the About dialog linking to the repository `LICENSE`.

### Changed

- `PROGRESS.md`, i18n catalogs and error messages updated for the new features.

## [0.1.0-alpha] - 2026-12-29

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
- Monaco Editor is now served locally: `apps/web/scripts/prepare-monaco.mjs` copies the
  `monaco-editor` AMD build and workers into `apps/web/public/monaco/vs` on dev/build
  (and portable builds/start), the Web server serves `/monaco/vs`, and
  `@monaco-editor/react` is configured to use it with no CDN dependency. If loading
  fails, the editor panel shows a localized error with a Retry button.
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
- Manual conversation compaction: `POST /api/chats/:id/compact`, the `/compact` slash
  command and the chat actions menu summarize messages up to the current position with
  the current chat model and existing summary prompt, update `chat.summary` and
  `summaryThroughMessageId`, record provider usage and publish a `chat.compacted` SSE
  event. Running, awaiting-approval and paused chats are rejected with clear errors;
  the UI shows progress, success and failure toasts.
- Manual checkpoints now save a full snapshot of editable project files (respecting
  ignore and secret rules and the snapshot size limits). The project info panel shows
  snapshot file counts/sizes and previews conflicts before restoring. Restoring keeps
  files changed through the file UI after the snapshot and removes drifted AI files;
  automatic checkpoints before file-mutating tools remain record-based.
- Database migration `0002_checkpoint_snapshots` adds checkpoint kind, file count and
  total bytes metadata columns.
- Added `tests/unit/checkpoints.test.ts` for snapshot creation, conflict preview and
  conflict-preserving restore.
- Project permissions editor in the project info panel backed by
  `GET/PUT /api/projects/:id/permissions`: reads and atomically writes
  `.rumecode/permissions.json` through the runner, shows the global and effective
  decision for each operation, disables options looser than the global setting with an
  explanation, offers a return-to-inherit option, displays validation errors and invalid
  existing files, and immediately applies saved overrides to subsequent agent tool
  evaluations.
- AI commit-message generation: the Git panel has a "Generate message with AI" button
  next to the commit message field, backed by authenticated
  `POST /api/projects/:id/git/commit-message`. The API reads the staged diff through
  the runner, rejects empty staged changes with a clear reason, uses the project default
  or global default model to produce a one-line subject and optional short body, reports
  missing models and provider errors honestly, and records usage. The result only fills
  the editable commit message field; nothing is committed automatically.
- Account security in Settings → General: an account card changes the administrator
  password with current, new and confirmation fields, backed by the authenticated,
  rate-limited `POST /api/auth/password` endpoint (Argon2id verification of the current
  password, rejection of short or unchanged passwords, new hash saved, current session
  kept and other sessions deleted). A "Sign out other sessions" button calls
  `POST /api/auth/sessions/revoke-others`, deletes all other sessions for the account
  and reports the count. Passwords and hashes are never returned by the API or logged.
- Active session management: `GET /api/auth/sessions` lists the signed-in sessions
  (ID, user agent, created/last-seen/expiry timestamps, current flag; never tokens or
  hashes) and `DELETE /api/auth/sessions/:id` revokes one non-current session with clear
  errors for the current session or missing IDs. Settings → General shows the session
  list with a current-session badge, per-session sign-out buttons, and refreshes the
  list and active count after every session change.
- Per-chat cost limits: `maxCostUsd` is stored on chats (database migration
  `0003_chat_cost_limit`) and validated when updating chat settings (`PATCH
  /api/chats/:id`) or sending a message (`POST /api/chats/:id/messages`). The chat menu
  opens a dialog to set or clear the limit in USD, and a strip in the chat header shows
  the current usage and limit. Before each new model step the agent runner compares
  cumulative chat usage (provider-reported usage with existing estimates) against the
  limit and stops with the existing `COST_LIMIT` error showing both the limit and the
  used amount; an empty limit falls back to the global cost budget only.
- Manual Git push: the Git panel has a Push button enabled only when there are unpushed
  commits, with a confirmation dialog showing the branch name, unpushed commit count
  and target upstream (or an origin upstream setup note). The authenticated
  `POST /api/projects/:id/git/push` route proxies to a runner `git push` that pushes
  only the current branch without force, sets `origin` and the current branch as
  upstream when none is configured, and reports missing remotes, detached HEAD, no
  commits, and authentication failures honestly; success and failure both refresh Git
  status.
- Keyboard shortcuts dialog: open it from the help button in the sidebar/mobile header
  or by pressing `?`, close with Esc, filter shortcuts by text, and see categories with
  key badges that switch between ⌘ and Ctrl by platform. Added working global
  shortcuts for new chat (Mod+Shift+O), sidebar search (Mod+K), settings (Mod+,),
  sidebar toggle (Mod+B), bottom panel toggle (Mod+J), chat send/newline and terminal
  copy/paste.
- Terminal auto-reconnect and session persistence: terminal WebSocket connections now
  carry a stable terminal ID, the runner keeps the PTY session alive for a 60-second
  grace period after disconnect and replays bounded missed output on reattach, and the
  terminal view reconnects automatically with exponential backoff (up to 8 attempts)
  while showing a localized reconnecting indicator. Closing a terminal tab ends its
  session immediately; sandbox unavailability still reports `SANDBOX_UNAVAILABLE`
  without host fallback.
- Agent runs interrupted by an API restart: on startup, runs left `running` or `queued`
  in `agent_runs` are detected and paused independently with an `API_RESTARTED` reason
  and the affected chats are set to paused with a localized restart reason and the
  existing Resume button. Unfinished tool calls return to `approved` while completed,
  error, denied and awaiting-approval calls keep their state, partial streaming
  assistant messages are marked as interrupted, and Resume continues from the saved
  messages, tool-call results and summary without re-executing finished tool calls;
  resume failures record honest error messages.
- Git branch deletion: the branch menu in the Git panel now lists non-current branches
  under "Delete branch". Choosing one opens a confirmation dialog naming the branch;
  after confirmation, the authenticated branch API calls the runner's safe
  `git branch -d`, which rejects the current branch, missing branches and unmerged
  branches with clear reasons and never force-deletes. Success and failure are shown
  in toasts, and both the branch list and Git status refresh afterwards.
- Selective checkpoint restore: the checkpoint restore preview now lists every file
  that differs from the checkpoint with its path, change type (added/modified/deleted)
  and conflict status. Files can be selected with checkboxes, Select all / Deselect all
  buttons and a "Restore selected" action that passes the chosen paths to the
  authenticated restore endpoint (`POST /api/projects/:id/checkpoints/:checkpointId/restore`
  accepts an optional `paths` array), restoring only those files through the runner
  while still skipping user-modified conflicts and leaving unselected files untouched.
  The existing "Restore all" action remains, and result toasts report both restored
  files and skipped conflicts.
- Ignore file editor: open it from the file explorer header or Project info to edit
  `.gitignore`, `.rumecodeignore` and `.rumecode/ignore` in tabs inside a 640px dialog.
  Current contents are loaded through `GET /api/projects/:id/ignore-files` (missing
  files start as new empty files), saving uses the runner's atomic write through
  `PUT /api/projects/:id/ignore-files` with path, null-byte and size validation, and
  load/save/validation errors stay visible inside the dialog. A note states that secret
  files remain excluded from AI tools regardless of these settings. Saving refreshes the
  file tree and search results, and the editor and buttons show a spinner/disabled state
  while saving.
- Monthly cost budget alerts: Settings → Agent has a monthly cost budget field in USD
  (blank disables it; validated from 0 to 1,000,000 by the settings schema and API).
  `GET /api/usage/monthly` sums this month's `usage_records.cost_usd` values, adding
  measured and estimated costs as recorded, using the configured timezone. When a
  budget is set, the Usage dialog and status bar show the month's spend and percentage,
  switch to a warning at 80% and a limit-reached state at 100%, and visibly note that
  estimated costs are included; when no budget is set, no budget display appears.
  Nullable numeric settings (`maxTokenBudget`, `maxCostUsd` and the new monthly budget)
  now load back correctly after saving.
- Manual Git pull: the Git panel header has a Pull button enabled only when the current
  branch is behind its upstream. A confirmation dialog shows the branch, incoming
  commit count and upstream before calling the authenticated
  `POST /api/projects/:id/git/pull` route, which runs `git pull --ff-only --no-rebase`
  through the runner. Uncommitted local changes, a missing upstream and diverged
  branches are rejected with clear reasons without touching local changes; success and
  failures (including authentication errors) are reported honestly in toasts, and Git
  status, the file tree and diffs are refreshed afterwards. Pull is never automatic.
- Per-file diff review in the Diff panel: the diff is parsed into file sections shown
  in a scrollable list with the path, change type badge (A/M/D/R) and added/removed
  line counts; selecting a file displays only that file's diff with the existing line
  coloring, the staged/unstaged toggle and refresh remain, and a banner indicates when
  the server truncated the diff.
- Usage dashboard period navigation: on the Today, Last 7 days and Last 30 days tabs,
  Previous and Next period buttons move the dashboard between periods and the dialog
  shows the displayed start and end dates in the configured timezone. Next stops at the
  current period, Previous can go arbitrarily far back into periods with no data, and
  changing the tab returns to the current period. `GET /api/usage` and
  `GET /api/usage/export` accept an optional `offset` parameter and filter the existing
  usage records by configured-timezone day boundaries, so totals, the daily chart,
  breakdowns, recent requests and CSV/JSON exports all follow the selected period. All
  time and the filters keep their previous behavior, and periods without data show an
  honest empty state.
- Project instruction file editor: Project info now has an "Edit project instructions"
  button that opens a 640px dialog with tabs for `AGENTS.md` and
  `.rumecode/instructions.md`. The current contents are loaded through
  `GET /api/projects/:id/instruction-files` (missing files start as new empty files),
  and saving writes atomically through the runner via
  `PUT /api/projects/:id/instruction-files` with path, null-byte and 1 MB size
  validation whose errors stay visible inside the dialog. A note states that saved
  instructions are included in the agent's prompt starting with the next agent run.
  After saving, project info, file tree and diffs refresh, and buttons and the editor
  are disabled with a spinner while saving.
- Apply chat code blocks to files: code blocks in assistant messages of project chats
  now have an "Apply to file" button in their header. It opens a 640px dialog where you
  choose an existing project file or enter a new relative path, reads the current file
  (missing paths are shown as new files), and previews the resulting diff with the
  target path and added/removed line counts. Applying writes the code block through the
  authenticated runner-backed file API (atomic write, creating new paths), reports path
  validation and write errors inside the dialog, and refreshes the file tree, file
  queries and any open editor tab for the applied file. Nothing is written until you
  confirm.
- Search-and-replace in the file search panel: content search now includes a replacement
  input and "Replace all" action. It opens a 720px confirmation dialog showing the match
  and file counts plus per-file before/after preview lines loaded from the authenticated
  `POST /api/projects/:id/search/replace/preview` API. Confirming calls
  `POST /api/projects/:id/search/replace`, which rewrites matched files atomically
  through the runner, follows the same ignore/secret and binary-file rules as content
  search, reports per-file failures and scan truncation honestly, and refreshes the file
  tree, search results and open editors afterwards.
- Documentation (English and Japanese READMEs and guides, including a portable and
  updates guide), architecture, security, contribution and roadmap documents, unit
  tests (including version comparison) and GitHub Actions CI with portable script checks
  and a Docker Compose smoke job.

### Security

- AES-256-GCM encryption for provider API keys and custom header values; API keys are
  never returned to the browser or included in data exports.
- Argon2id password hashing, HTTP-only session cookies, SHA-256 session hashes, rate
  limits for login, setup and password changes, first-party origin/CSRF checks and
  optional secure cookies/trusted proxy mode.
- API ↔ runner authentication with a shared generated service token.
- Path and symlink containment for project files, Zip Slip and zip-bomb checks, and
  size limits on uploads, reads, search and command output.

### Known limitations

- `pnpm-lock.yaml` is not committed yet; Docker builds use `--no-frozen-lockfile`.
- No build, lint, typecheck or test results have been recorded yet in this workspace.
- Checkpoints capture file operations only; shell commands and Git operations are not
  checkpointed. Manual snapshot restore protects changes made through the file UI after
  the snapshot, not edits made in a terminal.
- `/redo` is unavailable.
- Push and Pull are manual only. Push never force-pushes; Pull is fast-forward only and
  requires a clean worktree. Authentication uses the repository's configured Git
  credentials or remote URL, and there is no pull request workflow yet.
- Provider limits are only available for OpenKodo, DeepSeek and OpenRouter.
- Terminal sessions are kept for a 60-second grace period after disconnect; if the
  runner itself restarts, terminal processes end.
- No Playwright E2E tests yet.
- Portable archives need Node.js 22.12+ on the host and network access on first run; no
  bundled Node runtime is included yet.
- Command and terminal execution in the portable edition requires Linux `bubblewrap`;
  macOS and Windows report `SANDBOX_UNAVAILABLE` unless run through Docker.
- Update checks require a public GitHub repository; releases have not been published
  yet, and portable self-updating only replaces packaged portable installs.
