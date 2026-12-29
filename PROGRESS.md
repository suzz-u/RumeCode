# RumeCode Progress

Status of the `v0.1.0-alpha` implementation. This file records what is actually in the
repository, what has been verified, and what is still missing. It is updated as the
project is built and tested.

## Current verification status

- **Source implementation:** written in this workspace.
- **Build / typecheck / lint / tests:** verified by GitHub Actions CI for commits
  `9ffe8c9` and `91de5b1` (`pnpm install`, portable script checks, `pnpm typecheck`,
  `pnpm lint`, `pnpm test`, `pnpm build`, local Monaco asset check and the Docker Compose
  smoke test all passed). For `4de3bda` (the final feature/refinement commit),
  `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`, the portable script checks,
  the local Monaco asset check and the Docker Compose smoke test also all passed. These
  commands could not be run directly in this workspace because it has no shell.
- **Lockfile:** `pnpm-lock.yaml` has not been generated or committed yet. Dockerfiles
  and CI still use `pnpm install --no-frozen-lockfile`.
- **Docker Compose:** the CI smoke test built the images and verified `/health`, the Web
  proxy and Monaco assets. The `v0.1.0-alpha` acceptance scenario (setup wizard →
  provider → project → AI builds a ToDo app) has **not** been executed manually yet.
- **Portable edition:** the Release workflow built `rumecode-portable.tar.gz`,
  `rumecode-portable.zip` and `SHA256SUMS.txt` and published them in the
  `v0.1.0-alpha` GitHub Release. The launcher and updater flows have not been exercised
  end-to-end on Linux, macOS and Windows yet.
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
- [x] `@rumecode/database`: Drizzle SQLite schema and embedded migrations
      (settings, users, sessions, providers, models, projects, project settings, chats,
      messages, tool calls, agent runs, usage records, tasks, checkpoints; migrations
      `0002_checkpoint_snapshots` and `0003_chat_cost_limit`)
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
- [x] `@rumecode/i18n`: English, Japanese, Simplified Chinese (`zh-CN`) and Korean
      (`ko`) catalogs with typed message keys; Chinese/Korean translations fall back to
      English for untranslated keys and all catalogs are checked for key/placeholder
      parity in unit tests
- [x] `@rumecode/ui`: shadcn-style Radix/Tailwind primitives

### Runner

- [x] Token-authenticated internal Fastify service with sandbox availability check
- [x] Project workspaces with validated IDs and `.rumecode` defaults
- [x] Ignore handling plus mandatory secret filtering (`.env*`, keys, credentials,
      `.ssh`, cloud credential files)
- [x] File tree, text/binary read, raw download, multi-file read, info, atomic write,
      binary upload, exact-match edit, delete, move, copy, mkdir and multi-file patches
- [x] Filename and content search with result limits and ignore filtering
- [x] Search-and-replace preview/apply through the same walker, ignore/secret rules and
       binary-file exclusions as content search: previews grouped matches with
       before/after lines, counts and truncation, and apply rewrites each changed file
       atomically while reporting per-file failures honestly (new
       `tests/unit/search-replace.test.ts` added, not executed here)
- [x] Dependency detection and command detection
- [x] Sandboxed commands through `bubblewrap` with timeout, stop, output cap, process
      groups and clean environment; fails with `SANDBOX_UNAVAILABLE` when `bwrap` is
      missing (no host fallback)
- [x] Sandboxed terminals through `node-pty` + `bubblewrap` over WebSocket, keeping
      PTY sessions for a 60-second grace period after disconnect, reattaching by
      terminal ID with bounded output replay and terminating on tab close or grace
      expiry
- [x] Git status/diff/log/show/add/unstage/commit/push/pull/branch/init/clone; push only
      the current branch without force, sets `origin` as upstream when none is
      configured, and reports missing remotes, detached HEAD or no commits honestly;
      pull is fast-forward only (`--ff-only --no-rebase`), rejects uncommitted local
      changes, missing upstreams and diverged branches with clear reasons without
      modifying local changes, and reports the actual number of pulled commits;
      branches can be safely deleted with `git branch -d`, rejecting the current,
      missing or unmerged branch with clear reasons and no force option
- [x] ZIP import with Zip Slip, entry and size checks; ZIP export
- [x] Automatic pre-edit checkpoints and full manual snapshots of editable project files
      (ignore/secret rules, 5,000-entry and 32 MB limits) with restore preview listing
      differing files (path, added/modified/deleted, conflict status) and
      conflict-preserving restore for all files or only selected paths (skips
      user-modified files tracked in `user-edits.json` and leaves unselected files
      untouched)

### API

- [x] Fastify app with Argon2id login, cookie sessions, login/setup rate limits,
      origin/CSRF checks, security headers and error shapes
- [x] First-run setup status, provider connection test, atomic setup transaction
- [x] Encrypted provider CRUD, draft/saved connection tests, model discovery, quotas
- [x] Model CRUD, favorites, defaults and fallback validation
- [x] Project CRUD, clone, ZIP import, favorite, permissions/instructions context
- [x] Account security routes: authenticated `POST /api/auth/password` (Argon2id
      verification of the current password, rate limited, rejects short and unchanged
      passwords, stores the new hash, keeps the current session and deletes other
      sessions) and `POST /api/auth/sessions/revoke-others` (deletes other sessions and
      returns the count); passwords and hashes are never returned or logged
- [x] Account session list API: `GET /api/auth/sessions` returns the current user's
      sessions (id, user agent, timestamps, expiry, current flag; no tokens or hashes)
      and `DELETE /api/auth/sessions/:id` revokes one non-current session with clear
      errors for the current session or missing IDs
- [x] Project permission policy API (`GET/PUT /api/projects/:id/permissions`) reading and
      atomically writing `.rumecode/permissions.json` through the runner, rejecting
      overrides looser than the global settings with validation details, reporting invalid
      existing files, and returning global/override/effective policies
- [x] Project ignore file API (`GET/PUT /api/projects/:id/ignore-files`) returning the
      contents of `.gitignore`, `.rumecodeignore` and `.rumecode/ignore` (missing files
      are reported as new empty files), validating the allowed paths, rejecting null
      bytes and content over the write limit, and saving through the runner's atomic
      write (new `tests/unit/ignore-files.test.ts` added, not executed here)
- [x] Project instruction file API (`GET/PUT /api/projects/:id/instruction-files`)
      returning the contents of `AGENTS.md` and `.rumecode/instructions.md` (missing
      files are reported as new empty files), validating the allowed paths, rejecting
      null bytes and content over the write limit, and saving through the runner's
      atomic write (new `tests/unit/instruction-files.test.ts` added, not executed
      here)
- [x] File, search, dependency, git, checkpoint and ZIP routes proxied through runner,
      including authenticated manual `POST /api/projects/:id/git/pull` for fast-forward
      pulls, and authenticated `POST /api/projects/:id/search/replace/preview` /
      `POST /api/projects/:id/search/replace` for search-and-replace preview and apply
- [x] Chat CRUD, messages with `@file`/`@folder`/`@git`/`@terminal`/`@selection`
      context, stop/resume/regenerate, duplicates/branches, export
- [x] Persistent agent loop: tools, approvals, checkpoints, context summarization,
      budget/time/error/loop limits, automatic retries before output, usage records
- [x] API restart recovery: at startup, agent runs left in `running` or `queued` are
      detected and paused independently with an `API_RESTARTED` reason, their chats are
      set to `paused` with the restart reason (localized in the Web UI paused banner),
      interrupted streaming assistant messages are marked as errors, unfinished tool
      calls return to `approved` while completed/error/denied/awaiting-approval calls
      keep their state, and Resume continues from the saved messages, tool-call results
      and summary without re-executing finished tool calls (new
      `tests/unit/agent-recovery.test.ts` added, not executed here)
- [x] Per-chat cost limits: `maxCostUsd` is stored on chats (migration
      `0003_chat_cost_limit`) and validated in the chat update/send APIs; before each
      new model step the runner compares cumulative chat usage from usage records
      against the limit and stops with `COST_LIMIT`, including limit and usage amounts
- [x] Monthly usage budget: `monthlyCostBudgetUsd` is validated (0–1,000,000, nullable)
      by the settings schema and saved through the settings API; `GET /api/usage/monthly`
      sums current-month `usage_records.cost_usd` values (measured and estimated) using
      the configured timezone (new `tests/unit/monthly-budget.test.ts` added, not
      executed here)
- [x] Manual conversation compaction (`POST /api/chats/:id/compact`) using the current
      chat model and summary prompt, rejecting active/approval/paused chats, updating
      `summary`/`summaryThroughMessageId`, recording usage and emitting `chat.compacted`
      SSE events
- [x] Usage dashboard period navigation: `GET /api/usage` and
      `GET /api/usage/export` accept an optional `offset` (0 = current period, positive
      = that many periods earlier, clamped to 0–100,000) and aggregate existing
      `usage_records` using configured-timezone day boundaries; the response includes
      `offset`, `periodStart`, `periodEnd` and `canGoNext`. Daily buckets, totals,
      breakdowns, recent requests and CSV/JSON exports follow the selected period
      (new `tests/unit/usage-period.test.ts` added, not executed here)
- [x] SSE chat events with replay ring, usage dashboard/export and full data export
- [x] AI commit message generation (`POST /api/projects/:id/git/commit-message`)
      using the project or default model and the runner staged diff, rejecting empty
      staged diffs, redacting provider errors and recording usage
- [x] Authenticated terminal WebSocket proxy
- [x] Update check service (`GET /api/updates/check`) using GitHub Releases with an
      8 second timeout, 10 minute success cache, rate limiting and honest error results;
      `POST /api/updates/apply` (portable edition only) runs the packaged updater and
      schedules a launcher restart; the launcher restarts API, runner and Web UI
      automatically after an update marker is written
- [x] Saved prompt templates API (`GET/POST /api/prompt-templates`, `DELETE
      /api/prompt-templates/:id`) backed by the `prompt_templates` table (migration
      `0004_prompt_templates`), with name/content validation and a unit test
- [x] Provider model import API (`POST /api/providers/:id/models/import`) that
      re-fetches the provider model list and adds missing selected models with
      provider-returned metadata, skipping existing models and rejecting selections
      that match no provider models
- [x] Project agent run history API (`GET /api/projects/:id/agent-runs`) listing
      recent runs with duration, cost, tool-call count and error details
- [x] Git commit file preview and restore APIs (`GET /api/projects/:id/git/commit-files`,
      `GET /api/projects/:id/git/commit-file`, `POST /api/projects/:id/git/restore-file`)
      backed by runner `git diff-tree`/`git show` including deleted files from the
      parent commit and rejection of binary files for text restore

### Web UI

- [x] Next.js app with custom Node server proxying `/api/*` and `/ws/*` to the API
- [x] Setup wizard and login screen
- [x] Resizable desktop workspace, responsive mobile drawers, persisted layout
- [x] Chat view with streaming, reasoning, tool cards, approvals, tasks, usage and
      manual `/compact` / menu compaction with progress indicator and toasts
- [x] Chat cost limit dialog from the chat menu (set or clear in USD), persistent
      limit/usage strip in the chat view, and localized cost-limit errors
      (new `tests/unit/chat-cost-limit.test.ts` added, not executed here)
- [x] Chat code-block apply dialog: assistant code blocks in project chats have an
      "Apply to file" button that opens a 640px dialog to choose an existing project
      file or enter a new relative path, loads the current file, shows a monospace diff
      preview with target path and +/- counts, and writes the code block only on
      confirmation through the authenticated runner-backed file API; path validation
      and write errors stay in the dialog, new paths are created, and the file tree,
      file queries and open editor tab refresh after applying
- [x] Command palette (`Mod+K`/Ctrl+K or the sidebar/mobile header button) with action,
      settings, chat, project and active-project file search, keyboard navigation and
      filtering; `/` opens sidebar chat search and the shortcuts dialog documents both
- [x] Saved prompt templates dialog opened from the composer toolbar: search, insert
      into the composer (does not send), create with name/content validation, and delete
      with confirmation
- [x] Provider model auto-detect dialog in Settings → Models and model selection after a
      successful provider connection test, with select all/clear, existing-model badges,
      bulk import and "save and import" for new providers
- [x] Project info run history dialog showing recent agent runs with started time,
      status badge, model, duration, cost, tool calls and error details
- [x] Git history "Restore from commit" dialog with changed-file list, before/after
      diff preview against the working file, binary-file message, deleted-file support
      and restore into the worktree (never commits)
- [x] Startup (and periodic) update banner when GitHub Releases has a newer version,
      dismissible per version, with a release notes link and one-click "Update now" for
      the portable edition; Settings → About one-click portable update with
      progress/error states, detailed updater errors, automatic restart polling and
      manual reload fallback
- [x] Simplified Chinese and Korean interface support: locale labels in Settings and the
      setup wizard, four-language setup language cards, AI response language choices,
      localized provider/setup errors, Intl formatting for all locales and expanded
      Chinese/Korean message catalogs with English fallback
- [x] Setup wizard completion flow: automatic sign-in after setup and an optional
      "create your first project" form that creates the project, selects it and opens the
      app immediately, while still allowing the user to skip and create one later
- [x] Command palette theme toggle and update-check commands, loading skeleton for
      pending chat/project lists, and a guard that keeps global shortcuts from firing
      while any modal dialog is open
- [x] File search panel replace: content search now has a replacement input and
      "Replace all" action that opens a 720px confirmation dialog with match/file counts
      and per-file before/after lines from the preview API. Confirming rewrites matched
      files through the authenticated runner API, follows the secret/ignore and binary
      rules of content search, reports failed files and truncation honestly, and
      refreshes the file tree, search results and open editors after applying
- [x] Composer with mentions, slash commands, file/image attachments and selection context
- [x] Chat list (search, favorites, pin/rename/duplicate/branch/export/delete)
- [x] Projects panel (create, clone, ZIP import via button or drag/drop, favorites)
- [x] File explorer (tree, search, upload, download, create, rename, move, copy, delete)
- [x] Ignore file editor dialog opened from the file explorer header and Project info:
      tabs for `.gitignore`, `.rumecodeignore` and `.rumecode/ignore`, current contents
      loaded per file with missing files shown as new, monospace editor, a visible note
      that secret files stay excluded regardless of these files, inline load/save
      errors, disabled controls and spinner while saving, and file tree/search refresh
      after saving
- [x] Project instruction file editor dialog opened from the Project info panel:
      tabs for `AGENTS.md` and `.rumecode/instructions.md`, current contents loaded per
      file with missing files shown as new, monospace editor, an inline note that saved
      instructions are included in the agent's prompt starting with the next agent run,
      inline load/save errors, disabled controls and spinner while saving, and project
      info, file tree/diffs and file queries refreshed after saving; the agent reads the
      saved files from the runner at the start of each run
- [x] Git panel (init, branch, stage/unstage, commit, history, diff panel) with AI
      commit-message generation into the editable message field (no automatic commit),
      a manual Push button enabled only with unpushed commits, guarded by a
      confirmation dialog showing branch and commit count and refreshing Git status
      after success or failure, and a manual Pull button enabled only when the current
      branch is behind its upstream, guarded by a confirmation dialog showing branch,
      incoming commit count and upstream, and refreshing Git status, file tree and
      diffs after success or failure; the branch menu also lists non-current branches
      under Delete branch, confirms the branch name, deletes safely through the runner
      and reports honest success/failure toasts while refreshing branches and status
- [x] Monaco editor tabs/drafts/save with locally served assets and language workers
      (`/monaco/vs`, copied at build/prepare time), localized load error with Retry,
      preview panel, tasks, project info, checkpoint snapshots with file count/size
      metadata and a restore preview dialog with per-file checkboxes, select all/deselect
      all, Restore selected and the existing Restore all action reporting restored and
      skipped conflict counts
- [x] Project info Permissions section showing global and effective decisions per
      operation, Allow/Ask/Deny selection with looser options disabled and explained,
      inherit option, validation error display and save through the permissions API
- [x] Diff panel with a per-file review list: changes are parsed into file
      sections (added/modified/deleted/renamed) with path and +/- line counts in a
      scrollable list, selecting a file shows only its diff while keeping the existing
      line coloring, the staged/unstaged toggle and refresh, and a banner reports
      server-side truncation (`tests/unit/diff-parser.test.ts` added, not executed here)
- [x] Bottom panel: terminals, command output, problems, debug console, client logs
- [x] Terminal view auto-reconnects after connection loss with exponential backoff
      (up to 8 attempts), resumes the same runner PTY session, shows a localized
      reconnecting indicator, and keeps scrollback/output continuity
- [x] Keyboard shortcuts dialog opened from header help buttons and the `?` key,
      closed with Esc, with category grouping, a search filter, OS-aware ⌘/Ctrl key
      labels, and working global shortcuts for new chat, sidebar search focus,
      settings, sidebar/bottom panel toggles, help, chat send/newline and terminal
      copy/paste
- [x] Status bar: model, API state, SSE reconnect, branch, tokens, context, speed,
      TTFT, elapsed, cost
- [x] Settings dialog: General, Appearance, AI providers, Models, Agent, Permissions,
      Editor, Terminal, Data, About (autosave, export, cache clearing, sign out)
- [x] Settings → General account card: current/new/confirm password form with
      validation and rate-limit errors, signed-in session list with current-session
      badge, per-session sign-out buttons and an updated active count, plus a button to
      sign out other sessions and report how many were signed out
- [x] About → App updates card: current version, check for updates, release notes,
      release files, and update instructions for Docker, portable and source editions
- [x] Usage dialog: range/filters, tiles, daily chart, breakdowns, recent requests,
      CSV/JSON export and provider limit states
- [x] Usage dialog period navigation: Today, Last 7 days and Last 30 days show Previous
      and Next period buttons and the displayed start/end dates in the configured
      timezone; Next is disabled on the current period, Previous can go further back
      into periods with no data, changing tabs resets to the current period, all-time
      stays unchanged, exports follow the selected period, and empty periods show an
      honest no-data message
- [x] Monthly budget alerts: Settings → Agent includes a monthly cost budget field
      (blank disables it, validated 0–1,000,000 USD), and when set the Usage dialog card
      and status bar indicator show the month's spend and percentage with a warning at
      80% and a limit-reached state at 100%, a note that estimated costs are included,
      and nothing when no budget is set
- [x] English, Japanese, Simplified Chinese and Korean UI, dark default with
      light/system themes, local fonts (Chinese/Korean translations are partial and
      fall back to English for untranslated keys)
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

- [x] `README.md` (Japanese), `README.en.md` (English), `LICENSE` (RumeCode Restricted
      License with historical MIT notice), `CHANGELOG.md`
- [x] `ARCHITECTURE.md`, `SECURITY.md`, `CONTRIBUTING.md`, `AGENTS.md`, `ROADMAP.md`
- [x] `docs/en` and `docs/ja` guides (setup, configuration, providers, security, portable)
- [x] `examples` acceptance prompt
- [x] `.env.example`, `.gitignore`, `.dockerignore`, `.prettierrc.json`
- [x] `.github/workflows/ci.yml`, `.github/workflows/release.yml` and a bug report
      issue template

## Known limitations and gaps (v0.1.0-alpha)

- `pnpm-lock.yaml` is not committed yet; Docker builds and CI use `--no-frozen-lockfile`.
- CI typecheck, lint, unit tests, production Web build, Monaco asset check and the Docker
  Compose smoke test passed on GitHub Actions for commit `9ffe8c9`; these commands could
  not be run directly in this workspace (no shell), and live provider/manual acceptance
  checks are still unverified.
- The local Monaco asset preparation (`apps/web/scripts/prepare-monaco.mjs`), the
  `/monaco/vs` static route and the editor Retry UI have not been executed in this
  workspace (no shell); CI checks that the copied assets exist in the build and portable
  staging output.
- Manual conversation compaction (API endpoint, SSE event and UI) has not been executed
  in this workspace (no shell); typecheck/build and a real provider round-trip remain to
  be verified.
- AI commit-message generation (API endpoint and Git panel button) has not been executed
  in this workspace (no shell); typecheck/build and a real provider round-trip remain to
  be verified.
- Password change, session list/individual sign-out and other-session sign-out (API
  endpoints, Settings → General account card and the auth unit test) have not been
  executed in this workspace (no shell); typecheck/build and a live login/session
  round-trip remain to be verified.
- Per-chat cost limits (migration `0003_chat_cost_limit`, chat update API validation,
  agent-runner enforcement, chat menu dialog/usage strip and the new chat cost limit
  unit test) have not been executed in this workspace (no shell); typecheck/build and a
  live run that reaches the limit remain to be verified.
- Git Push (runner command, authenticated push route, Git panel button/confirmation and
  upstream setup) has not been executed in this workspace (no shell); typecheck/build
  and a real push to a remote remain to be verified.
- Git Pull (runner fast-forward command, authenticated pull route, Git panel
  button/confirmation and workspace refresh) has not been executed in this workspace
  (no shell); typecheck/build and a real fast-forward pull from a remote remain to be
  verified.
- Keyboard shortcuts dialog and global shortcut handling have not been executed in this
  workspace (no shell); typecheck/build and browser-level shortcut checks remain to be
  verified.
- The per-file diff review panel (`apps/web/src/lib/diff-parser.ts`,
  `apps/web/src/components/diff-panel.tsx`) and `tests/unit/diff-parser.test.ts` have not
  been executed in this workspace (no shell); typecheck/build and browser-level diff
  checks remain to be verified.
- Recovery of interrupted agent runs after an API restart (startup pause/cleanup,
  paused-chat restart reason and Resume from saved tool-call state, plus
  `tests/unit/agent-recovery.test.ts`) has not been executed in this workspace (no
  shell); typecheck/build and a restart during a live run remain to be verified.
- Monthly cost budgets (settings field/validation, `GET /api/usage/monthly` aggregation,
  Usage dialog card, status bar alert and `tests/unit/monthly-budget.test.ts`) have not
  been executed in this workspace (no shell); typecheck/build and live 80%/100% threshold
  checks remain to be verified.
- The ignore file editor dialog, project ignore file API and
  `tests/unit/ignore-files.test.ts` have not been executed in this workspace (no shell);
  typecheck/build and a live edit/save round-trip remain to be verified.
- The project instruction file editor dialog, instruction file API and
  `tests/unit/instruction-files.test.ts` have not been executed in this workspace (no
  shell); typecheck/build and a live edit/save round-trip followed by an agent run
  remain to be verified.
- Selective checkpoint restore (runner path filtering, restore preview file list with
  checkboxes, Restore selected/Restore all actions and the extended
  `tests/unit/checkpoints.test.ts`) has not been executed in this workspace (no shell);
  typecheck/build and live selective restore checks remain to be verified.
- Git branch deletion (runner safe delete, API action and Git panel menu/confirmation)
  has not been executed in this workspace (no shell); typecheck/build and a live
  merged/unmerged/current branch check remain to be verified.
- Usage dialog period navigation (offset handling in the usage service and
  dashboard/export routes, previous/next controls and period range display, and
  `tests/unit/usage-period.test.ts`) has not been executed in this workspace (no shell);
  typecheck/build and browser-level period switching remain to be verified.
- Applying chat code blocks to files (code-block apply button, apply/preview dialog,
  diff preview helper and `tests/unit/text-diff.test.ts`) has not been executed in this
  workspace (no shell); typecheck/build and a live apply/preview round-trip remain to be
  verified.
- Search-and-replace preview/apply (runner search helpers, authenticated API routes,
  search panel replacement input, confirmation dialog and `tests/unit/search-replace.test.ts`)
  has not been executed in this workspace (no shell); typecheck/build and a live
  preview/apply round-trip across matched, ignored, binary and failing files remain to be
  verified.
- Playwright E2E tests/configuration do not exist yet, although the root `test:e2e`
  script is present.
- No screenshots yet.
- Manual checkpoints save a full snapshot of editable project files within the
  5,000-entry / 32 MB limits. Restore preserves changes made through the file UI after
  the snapshot (tracked in `user-edits.json`) and reports them as conflicts; shell,
  terminal and Git changes are not tracked as user edits and are treated as drift.
- Automatic checkpoints cover file-mutating tools only, not shell commands or git
  mutations. Terminal/copy/file edits made by the user are preserved on restore.
- `/redo` reports unavailable; `undo` restores the latest checkpoint.
- Push and Pull are manual only. Push never force-pushes; Pull is fast-forward only and
  refuses to run while the project has uncommitted local changes. Authentication uses
  the repository's configured Git credentials or remote URL; authentication failures
  are shown as-is in the Push/Pull error toasts. No GitHub/GitLab token UI or pull
  request workflow exists yet.
- Provider quota/limit data is only available for OpenKodo, DeepSeek and OpenRouter;
  other providers show "Unavailable for this provider".
- Terminal sessions are kept for a 60-second grace period after a WebSocket disconnect
  and are replayed on reconnect; if the runner process itself restarts, PTY sessions
  end. Terminal WebSocket auto-reconnect has not been executed in this workspace (no
  shell); typecheck/build and a live reconnect against bubblewrap remain to be verified.
- Preview panel is an inline file preview; the Web preview panel opens an arbitrary URL
  in an iframe. Dev-server ports are not published automatically by `compose.yaml`.
- Project permissions can only tighten the global policy. The project permissions API
  and editor have not been executed in this workspace (no shell); typecheck/build and a
  live save round-trip remain to be verified.
- GitHub Actions CI checks, Docker Compose smoke test and the Release workflow passed
  for commit `9ffe8c9`; the `v0.1.0-alpha` GitHub Release is published with the two
  portable archives and `SHA256SUMS.txt`.
- The bubblewrap sandbox requires Linux user namespaces; Compose grants
  `seccomp:unconfined` to the runner so `bwrap` can create namespaces inside Docker.
  If the host blocks unprivileged user namespaces, commands fail with
  `SANDBOX_UNAVAILABLE` instead of running on the host.
- Portable edition scripts are checked in CI and the Release workflow produced the
  archives, but the launchers/updater have not been exercised end-to-end in this
  workspace or on Windows/macOS yet. The portable builder's `.zip` output needs `zip` on
  Unix or `tar.exe` on Windows (the Release workflow installs `zip`); `.tar.gz` is always
  produced when `tar` is available.
- The portable edition requires Node.js 22.12+ on the host and network access on first
  run for `pnpm install` (pnpm, Corepack or npx is used). There is no bundled Node
  runtime in the archives yet, although the launchers already prefer `node/` when
  present.
- Portable command and terminal execution needs Linux with `bubblewrap`. On macOS and
  Windows those features return `SANDBOX_UNAVAILABLE` (no host fallback); use Docker
  Compose with Linux containers for full execution there.
- Update checks only work against a public GitHub repository (no token is sent). The
  `v0.1.0-alpha` release is published on `suzz-u/RumeCode`, so update checks can find it.
- In-app update checks never download or install anything automatically until you press
  "Update now" in Settings → About on the portable edition. One-click in-app updates
  are only available for the packaged portable edition; Docker Compose and source
  checkouts show `git pull` / `docker compose up -d --build` instructions. The portable
  launcher restarts services automatically after an in-app update, but this restart flow
  has not been exercised end-to-end on Linux/macOS/Windows yet, and Windows file locking
  or older portable layouts may still require a manual `start.sh --update` /
  `start.cmd --update` and restart. The updater keeps `data/` and warns (rather than
  failing) when a release has no `SHA256SUMS.txt`.
- New roadmap features (command palette, prompt templates, agent run history, git
  restore from commit, provider model auto-detect/import, Chinese/Korean catalogs,
  startup update banner, portable in-app update/restart and setup wizard localization)
  plus the new unit tests (`tests/unit/prompt-templates.test.ts`,
  `tests/unit/locales.test.ts`, `tests/unit/updates-apply.test.ts`) passed the CI
  typecheck/lint/test/build job. They have not been exercised in a browser or manually
  end-to-end yet (in particular, the portable auto-update/restart flow and the live
  updater dialog still need a manual check).
- The Release workflow published its first real release (`v0.1.0-alpha`), but the
  portable updater's `--update` flow has not been tested end-to-end with two real GitHub
  releases yet.

## Next steps

1. Run `pnpm install` on a machine with a shell and commit the generated lockfile.
2. Run `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm build` locally as well as in
   CI, then update the Dockerfiles to use `--frozen-lockfile` once the lockfile exists.
3. Run the acceptance scenario locally: add a BYOK provider → create a project → ask
   the agent to build a working ToDo app → use the preview/terminal → verify restore.
4. Verify `bubblewrap` works inside the runner container and locally; capture real
   screenshots.
5. Test the portable launcher from a source checkout (`node portable/start.mjs`,
   `node portable/start.mjs --check-update`), then test the published `v0.1.0-alpha`
   archive on Linux, macOS and Windows, including first-run install and the `--update`
   flow against a second real release.
6. Add Playwright E2E coverage for setup/login, project creation, file editing and chat.
7. Address the limitations above (redo stack) and publish docs/screenshots.
