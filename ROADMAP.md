# Roadmap

RumeCode is at `v0.1.0-alpha`. The goal is a dependable, self-hosted AI coding agent
that uses your own provider keys and never pretends to do more than it does.

## v0.1.0-alpha — current

Core self-hosted agent experience:

- Docker Compose deployment (Web `18080`, internal API `18081`, runner `18082`).
- First-run setup, Argon2id login, encrypted BYOK providers and models.
- Projects (create, clone, ZIP import), file explorer, Monaco editor, previews,
  diff, git panel, terminals and sandboxed commands.
- Persistent agent loop with approvals, checkpoints, context summarization, budgets
  and usage dashboard.
- English/Japanese UI, dark default, docs, unit tests and CI.
- See [PROGRESS.md](PROGRESS.md) for verification status and known gaps.

## Next (alpha stabilization)

- Run and fix the first full typecheck, lint, test and production build; commit
  `pnpm-lock.yaml` and switch Docker builds to `--frozen-lockfile`.
- Execute and document the acceptance scenario: AI builds a working ToDo app in a
  project, with real screenshots of the result.
- Verify `bubblewrap` inside the Compose runner on common Linux hosts and document
  requirements when user namespaces are restricted.
- Test the portable edition end-to-end on Linux, macOS and Windows (first-run install,
  source launcher, archive build) and verify the `--update` flow against two published
  releases and `SHA256SUMS.txt`.
- Optionally bundle a Node.js runtime in portable archives so no host Node.js
  installation is required, and add a checksum/signature check for Docker images.
- Add Playwright E2E tests for setup/login, projects, file editing, chat streaming,
  approvals, checkpoints and usage.
- Add a real manual compact endpoint (`/compact`) and redo stack.
- Snapshot manual checkpoints (not only automatic pre-edit checkpoints).

## Beta

- **Sandbox:** optional network namespace isolation for commands, per-command
  resource limits, clearer sandbox diagnostics.
- **Providers:** richer capability handling for model discovery; additional
  official quota adapters with honest "unavailable" states for the rest.
- **Agent:** better context management UI, resumable runs after API restart,
  improved tool-call error recovery and cheaper summarization.
- **Git:** optional AI-generated commit messages, push and pull request workflows
  with explicit user approval, branch management UI.
- **Terminal:** automatic WebSocket reconnect and terminal session persistence.
- **Files/editor:** self-hosted Monaco assets (no CDN), multi-file diff review,
  project permission editor for `.rumecode/permissions.json`, ignore-file editor.
- **Usage:** budget alerts and per-chat cost limits, timezone-aware chart
  navigation.
- **Accessibility and mobile:** keyboard shortcuts help, focus management audit,
  improved mobile panel navigation.

## 1.0

- Stable database migrations with upgrade tooling.
- Multi-user accounts with roles (admin/member) and per-user session management.
- API tokens and a documented public API for automation.
- Backup/restore tooling and signed release images.
- Deployment guides for reverse proxies, HTTPS and remote runners.
- Plugin/tool extension mechanism that preserves the sandbox and permission model.

Have an idea not listed here? Open a discussion or issue with the problem you want
to solve.
