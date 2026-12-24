# AGENTS.md

Instructions for AI coding agents working in the RumeCode repository. Read this
before making changes.

## What this repository is

RumeCode is a self-hosted, BYOK AI coding agent: a Next.js Web UI (`apps/web`), a
Fastify API (`apps/api`), a sandboxed runner (`apps/runner`) and shared TypeScript
packages (`packages/*`). The default target is a Docker Compose deployment where the
Web UI is published on port `18080` and the API and runner stay internal.

## Commands

```bash
pnpm install          # lockfile is not committed yet; use --no-frozen-lockfile
pnpm typecheck        # tsc --noEmit across every workspace package
pnpm lint             # ESLint flat config
pnpm test             # Vitest unit tests
pnpm build            # typecheck apps and build Next.js
pnpm format           # Prettier
node portable/start.mjs        # portable launcher (no Docker; requires dependencies)
node portable/start.mjs --help
docker compose up -d --build   # full stack on http://localhost:18080
```

There is no shell in some working environments; if you cannot run a command, say so
and update `PROGRESS.md` instead of claiming it passed.

## Workspace layout

- `apps/web/src/components` — UI. `app-shell.tsx` owns the layout and dialogs;
  `chat-panel.tsx` owns the chat view; `settings-dialog.tsx` and
  `usage-dialog.tsx` own settings and usage; provider/model forms live in
  `provider-form-dialog.tsx` and `model-form-dialog.tsx`.
- `apps/web/src/lib/api.ts` — the browser API client. Add methods here when adding
  API routes.
- `apps/api/src/routes` — Fastify routes. Business logic belongs in
  `apps/api/src/services`.
- `apps/api/src/services/agent-runner.ts` — the persistent agent loop.
- `apps/runner/src` — filesystem, search, git, commands, terminals, checkpoints and
  ZIP handling. Every runner route requires the service token.
- `portable/` — dependency-free Node ESM launcher (`start.mjs`), updater (`update.mjs`)
  and wrappers (`start.sh`, `start.cmd`). `scripts/build-portable.mjs` packages them.
- `packages/shared/src/version.ts` — version comparison shared by the API update check;
  `portable/update.mjs` keeps an equivalent copy because it must run without installs.
- `packages/shared` — constants, DTOs, schemas, provider presets and pure utilities.
  Change this first when a request/response shape changes.
- `packages/database` — Drizzle schema and embedded migrations.
- `packages/permissions` — tool permission evaluation.
- `packages/providers` — provider adapters and SSE parsing.
- `packages/i18n/messages/{en,ja}.json` — UI strings.

## Invariants to preserve

1. **No fake features or fabricated data.** Do not invent model names, quotas,
   token counts or completion statuses. Show `—`/unavailable when data is missing.
2. **BYOK.** Never embed API keys or provider credentials. API keys stay on the
   server, encrypted with AES-256-GCM; the browser only sees a masked suffix.
3. **Secrets never reach AI tools or logs.** Mandatory secret patterns (`.env*`
   except examples, keys, credentials, `.ssh`, cloud config) are always filtered in
   the runner regardless of project ignore files. Redact secrets in errors/logs.
4. **Fail closed in the sandbox.** Commands and terminals run through `bubblewrap`.
   If it is unavailable, return `SANDBOX_UNAVAILABLE`; never fall back to the host.
5. **Project containment.** Validate project IDs, reject path traversal, absolute
   paths and symlink escapes. Check ZIP entries for Zip Slip and size limits.
6. **Service token boundary.** API ↔ runner calls require the runner token. The
   browser must not be able to reach the runner directly.
7. **Localization parity.** Add new message keys to both `en.json` and `ja.json`
   with identical `{placeholders}`. Do not hardcode UI text.
8. **Settings and schemas stay in sync.** Update `packages/shared/src/schemas.ts`,
   the API service and the settings form together.
9. **Usage honesty.** Estimated usage is labeled as estimated; measured and
   estimated request counts are kept separate.
10. **Portable scripts stay dependency-free.** `portable/start.mjs` and
   `portable/update.mjs` may only use Node.js built-ins and must not require
   `node_modules` to run `--help`, `--version` or `--check-update`.
11. **Updates never install silently.** The API and Settings → About only check
   GitHub Releases and return metadata. Only the explicit `--update` command replaces
   portable application files, and it must keep `data/` and verify `SHA256SUMS.txt`
   when the release provides it.

## Common tasks

- **Add a setting:** add the field to `Settings` and `DEFAULT_SETTINGS` in
  `packages/shared/src/types.ts`, add it to `settingsUpdateSchema`
  (`packages/shared/src/schemas.ts`), handle it in `apps/api/src/services/settings.ts`,
  add the control in `apps/web/src/components/settings-dialog.tsx` (and
  `SETTINGS_KEYS`), and add `en`/`ja` strings.
- **Add an agent tool:** define the schema/description in `packages/tools/src/index.ts`,
  map its operation in `packages/permissions/src/index.ts`, add an executor branch
  and Zod schema in `apps/api/src/services/tool-executor.ts` /
  `tool-schemas.ts`, implement the runner endpoint if it needs filesystem or process
  access, and add i18n keys for the tool label.
- **Add a provider preset:** add it to `PROVIDER_PRESET_IDS`
  (`packages/shared/src/constants.ts`) and `PROVIDER_PRESETS`
  (`packages/shared/src/providers.ts`) with the adapter, base URL and docs URL.
  No model names are required.
- **Add an API route:** implement it in `apps/api/src/routes`, add the client method
  in `apps/web/src/lib/api.ts`, and invalidate the relevant TanStack Query keys in
  the UI.
- **Add a test:** place it next to the source as `*.test.ts` inside `packages/*/src`
  so Vitest picks it up (`vitest.config.ts`).

## UI conventions

- Dark theme by default; use tokens such as `bg-background`, `bg-surface`,
  `bg-hover`, `border-border`, `text-foreground`, `text-muted`,
  `text-accent`, `text-destructive`, `text-warning`, `text-success`.
- Buttons and inputs come from `@rumecode/ui`; dialogs use the shared `Dialog`
  primitives. Use `ConfirmDialog` for destructive actions.
- Toasts come from `useToast()`. Use `variant: 'success' | 'error' | 'warning' | 'info'`.
- Icons come from `lucide-react`. Use common, stable icon names.
- Panels use the persisted UI store (`apps/web/src/store/ui.ts`) and
  `react-resizable-panels` with the `panel-handle` class.

## Workflow

- Make focused changes; do not reformat unrelated files.
- Do not edit `.next`, `node_modules`, build outputs or anything under `.git`.
- Keep `PROGRESS.md` truthful: record what is implemented, what was run and
  verified, and what remains. Never write that something passed unless it was run.
- Update `CHANGELOG.md` for user-visible changes.
- Do not create commits, push or open pull requests unless the user asks.
- Never commit real API keys, `.env` files or generated secrets.
