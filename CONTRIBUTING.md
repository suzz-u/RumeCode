# Contributing to RumeCode

Thanks for helping make RumeCode better. This is an alpha project: correctness,
security and clear scope matter more than adding features quickly.

## Ground rules

- **No fake features.** Do not add stubs that look like real features, fabricate model
  names or quota data, or silently fall back to unsafe behavior. It is better to return
  a clear error or mark a value unavailable.
- **BYOK only.** No built-in API keys or provider keys in the repository.
- **Secrets stay secret.** Never send API keys or custom header values to the browser,
  write them to logs or include them in exports.
- **No host fallback.** If the execution sandbox cannot be created, fail with
  `SANDBOX_UNAVAILABLE` instead of running commands on the host.
- **Keep both languages.** UI strings live in `packages/i18n/messages/en.json` and
  `ja.json`; add matching keys with the same placeholders in both files.
- **Be honest about estimates.** Usage that is estimated because a provider did not
  return token counts must remain marked as estimated.

## Development setup

Requirements: Node.js 22.12+ (Node 24 recommended), pnpm 12.30.1 and Git. On Linux,
install `bubblewrap` (`bwrap`) for local runner execution.

```bash
pnpm install --no-frozen-lockfile   # a lockfile is not committed yet
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

Use Docker Compose for a full end-to-end environment:

```bash
cp .env.example .env
docker compose up -d --build
docker compose logs -f
docker compose down          # add -v to remove volumes
```

The Web UI is at `http://localhost:18080`. Only that port is published.

## Project layout

| Path | Description |
| --- | --- |
| `apps/web` | Next.js UI and the proxy server |
| `apps/api` | Fastify API, SQLite access and agent runner |
| `apps/runner` | Project files, sandboxed commands, terminals, git, checkpoints |
| `packages/shared` | Shared constants, DTOs, presets, schemas and utilities |
| `packages/database` | Drizzle schema and embedded migrations |
| `packages/permissions` | Permission policies and tool evaluation |
| `packages/tools` | Tool definitions and JSON schemas |
| `packages/providers` | Provider adapters, SSE parsing, retries and quotas |
| `packages/agent` | Prompts, context fitting, budget and loop detection |
| `packages/security` | Encryption, hashing, redaction and path safety |
| `packages/i18n` | English, Japanese, Simplified Chinese and Korean message catalogs |
| `packages/ui` | Shared UI primitives |

Workspace packages export TypeScript source directly through `exports: "./src/index.ts"`.
The API and runner run with `tsx`; Next.js transpiles the packages it uses.

## Making changes

- Keep changes minimal and scoped. Match the surrounding code style (2-space
  indentation, single quotes, no semicolon-free shortcuts, strict TypeScript).
- Do not edit generated output (`.next`, `node_modules`, build artifacts).
- New runtime dependencies should be justified; prefer the Node.js standard library
  and existing packages.
- When changing a shared type, schema or API route, update every caller in the same
  change.
- When changing settings or request shapes, update `packages/shared/src/schemas.ts`
  and the API service together.

### Database changes

The initial migration is embedded in `packages/database/src/migrations.ts` so the
container can start without a migration CLI. For schema changes during alpha, update
the Drizzle schema and the embedded migration together, and make sure existing alpha
databases are either migrated or clearly affected. Add a note to `CHANGELOG.md` when a
change breaks existing data.

### UI and i18n

- Use the existing UI primitives from `@rumecode/ui` and the design tokens
  (`bg-background`, `bg-surface`, `text-muted`, `text-accent`, ...). Do not hardcode
  colors; the default theme is dark.
- All user-visible text must go through `t(...)` from `useAppSettings()`.
- Add every new key to both `en.json` and `ja.json` with matching placeholders.
- Keep destructive actions behind confirmation dialogs.
- The settings dialog autosaves valid draft changes when `autoSave` is enabled; keep
  validation messages localized.

### Security-sensitive changes

- Paths must stay inside the project root; reject traversal, absolute paths and
  symlink escapes. Reuse `@rumecode/security` helpers.
- Never bypass the mandatory secret file filter for AI file tools.
- Provider errors and logs must redact API keys and header values.
- Keep the API and runner service-token check on every runner route.
- New sandbox behavior must fail closed when isolation is unavailable.

## Tests and checks

Before opening a pull request, run:

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
node portable/start.mjs --help
node portable/update.mjs --help
node scripts/build-portable.mjs --out /tmp/rumecode-portable-check --no-archives
```

Unit tests live next to the code as `packages/**/src/**/*.test.ts` (Vitest, Node
environment) and are picked up by `vitest.config.ts`. Add tests for pure logic you
change: permission evaluation, schemas, parsing, budgets, path helpers and cost math.
Playwright E2E tests are planned; `pnpm test:e2e` is reserved for them.

Notes for this alpha:

- Build/typecheck/lint/test have not yet been recorded in this workspace; see
  `PROGRESS.md`.
- There is no committed lockfile yet, so installs use `--no-frozen-lockfile`. Commit
  `pnpm-lock.yaml` as soon as you generate it and switch Dockerfiles to
  `--frozen-lockfile`.
- Portable scripts live in `portable/` and must stay dependency-free Node ESM. Run
  `node --check` on them and exercise `node portable/start.mjs --help` before opening
  a pull request.
- Releases are created by pushing a tag that matches `package.json` version prefixed
  with `v` (for example `v0.1.0-alpha`). The Release workflow builds the Web UI,
  packages the portable edition with `scripts/build-portable.mjs` and attaches
  `rumecode-portable.tar.gz`, `rumecode-portable.zip` and `SHA256SUMS.txt`.

## Pull requests

- Describe what changed and why, and list the checks you ran.
- Update `PROGRESS.md` (what works, what was verified, what is still missing) and
  `CHANGELOG.md` for user-visible changes.
- Do not add screenshots unless they are from a real run of the app.
- Keep unrelated refactors out of the pull request.
- Be explicit about limitations and follow-up work.

## Reporting bugs and vulnerabilities

- Bugs and feature requests: open a GitHub issue using the bug report template.
- Security vulnerabilities: report privately as described in [SECURITY.md](SECURITY.md).

By contributing, you agree that your contributions are licensed under the terms in
[LICENSE](LICENSE).
