# RumeCode

**Your self-hosted, open-source AI coding agent.** Bring your own API key and let the
agent read and edit your project, run tests and commands in a sandbox, use a real
terminal, review diffs, and restore checkpoints — all from a browser UI that you run on
your own machine or server.

> Status: **v0.1.0-alpha** — usable core, with the limitations listed below and in
> [PROGRESS.md](PROGRESS.md).

## Features

- **BYOK providers** — DeepSeek, OpenAI, OpenRouter, Anthropic, Google Gemini, Groq,
  Mistral, xAI, Alibaba Cloud Model Studio, SiliconFlow, Together AI, Fireworks AI,
  OpenKodo, Malibu, Ollama, LM Studio, OpenAI-compatible endpoints and custom APIs.
  No model names are hardcoded: models are discovered from the provider or entered by you.
- **Autonomous agent** — tool calling loop with Ask / Plan / Agent / Auto modes,
  persistent approvals, budget and loop limits, automatic retries before output, and
  conversation summarization for long chats.
- **Real project workspace** — create projects, clone public Git repositories or import
  ZIP archives; browse, edit, upload, rename and search files with a locally served
  Monaco editor, previews and diffs.
- **Safe execution** — commands and terminals run in a `bubblewrap` sandbox with only
  the current project mounted at `/workspace`, plus secret files hidden from AI tools.
  If isolation is unavailable, execution fails instead of falling back to the host.
- **Checkpoints** — automatic snapshots before AI file edits and full manual snapshots,
  with a restore preview and conflict-preserving restore that keeps files you changed
  after the snapshot. A checkpoint timeline is available per project.
- **Chat experience** — streaming responses and reasoning, tool-call cards, approval
  prompts, tasks, attachments (images/text), `@file` / `@folder` / `@git` /
  `@terminal` / `@selection` mentions and slash commands.
- **Workflow tools** — command palette (`Mod+K` / Ctrl+K), saved prompt templates,
  apply chat code blocks to files, search-and-replace, restore files from Git commits,
  provider model auto-detect and bulk import, agent run history and per-project
  checkpoint restore.
- **Security first** — Argon2id passwords, encrypted API keys and custom headers
  (AES-256-GCM), HTTP-only sessions, CSRF/origin checks, login rate limits and
  secret redaction in logs and errors.
- **Localized UI** — English, Japanese, Simplified Chinese and Korean, dark by default
  with light/system themes.
- **Usage dashboard** — tokens, estimated cost, success rate, latency, speed, TTFT,
  daily chart, per-model/provider/project breakdowns, recent requests and CSV/JSON
  export. An optional monthly cost budget shows the month's usage in the Usage dialog
  and status bar, with warnings at 80% and a limit-reached state at 100% (measured and
  estimated costs are summed). Provider limits are shown only where the provider
  exposes an official endpoint (OpenKodo, DeepSeek, OpenRouter).

## Quick start (Docker Compose)

Requirements: Docker Engine with Compose v2 on a Linux host (or Docker Desktop with
Linux containers).

```bash
cp .env.example .env      # optional; review the settings
docker compose up -d --build
```

Open **http://localhost:18080** and follow the setup wizard:

1. Choose language and theme.
2. Create the administrator account (password hashed with Argon2id).
3. Add a provider preset, base URL and your API key; test the connection and pick or
   enter a model.
4. Name the workspace and finish.

Only port **18080** (the Web UI) is published. The API (`18081`) and runner (`18082`)
stay on the internal Docker network, and the browser reaches them through the Web
server's `/api/*` and `/ws/*` proxy.

> The first build installs packages with `pnpm install --no-frozen-lockfile` because a
> lockfile is not committed yet. See [PROGRESS.md](PROGRESS.md).

### What gets persisted

| Volume | Purpose |
| --- | --- |
| `rumecode-data` | SQLite database, users, chats, usage and settings |
| `rumecode-secrets` | API key encryption master key (`/secrets/master.key`) |
| `rumecode-runner-secret` | Shared API ↔ runner service token |
| `rumecode-projects` | Project files mounted into the runner sandbox |

## Portable edition (no Docker)

Requirements: Node.js 22.12+ on the machine that runs RumeCode, and network access on
first run (dependencies are installed automatically with pnpm, Corepack or npx).

From this repository:

```bash
node portable/start.mjs           # or: ./portable/start.sh  /  portable\start.cmd
```

From a release: download `rumecode-portable.zip` or `rumecode-portable.tar.gz` from
GitHub Releases, extract it, then run `./start.sh` (Linux/macOS) or `start.cmd`
(Windows).

- One command starts the API, runner and Web UI, picks free ports and opens
  `http://127.0.0.1:18080` (or the next free port).
- Data lives inside the folder: `portable-data/` in a source checkout, `data/` in a
  packaged portable release (SQLite database, secrets, workspaces, uploads, logs,
  update cache). Nothing outside the folder is modified.
- Commands and terminals use Linux `bubblewrap`. On macOS, Windows, or Linux without
  `bwrap`, the launcher reports that the sandbox is unavailable: chat, file editing,
  previews and checkpoints work, while commands and terminals return
  `SANDBOX_UNAVAILABLE` instead of running on the host.
- `start.sh --update` (Windows: `start.cmd --update`) updates a packaged release,
  verifying `SHA256SUMS.txt` when present and keeping `data/`.
- See the [portable guide](docs/en/portable.md) for all options and environment
  variables.

## Updates

RumeCode can check GitHub Releases for a newer version. Open **Settings → About →
App updates** and choose **Check for updates**. Nothing is downloaded or installed
until you run an update command.

| Edition | How to update |
| --- | --- |
| Docker Compose | `git pull && docker compose up -d --build` |
| Portable release | Stop RumeCode, then run `./start.sh --update` (Windows: `start.cmd --update`) |
| Source checkout | `git pull && pnpm install --no-frozen-lockfile` |
| Check only | `./start.sh --check-update` (or `node portable/update.mjs --check`) |

Update checks read the public GitHub repository configured by
`RUMECODE_UPDATE_REPOSITORY` (default `suzz-u/RumeCode`); forks should set it to their
own `owner/name`. Maintainers publish the portable archives and `SHA256SUMS.txt` by
pushing a tag that matches the package version (for example `v0.1.0-alpha`) or by pushing
the `release` branch, which runs the Release workflow.

## Local development

Requirements: Node.js 22.12+ (Node 24 recommended), pnpm 12.30.1, and on Linux
`bubblewrap` (`bwrap`) for running commands/terminals outside Docker.

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm lint
```

Run the services. Export one shared data directory first so the API and runner use
the same token and key, then start each service in its own terminal (or run
`pnpm dev` to start all three with that same environment):

```bash
# Use one shared data directory so the API and runner share the token and key.
export RUMECODE_DATA_DIR="$PWD/.rumecode-dev"

RUMECODE_RUNNER_URL=http://127.0.0.1:18082 \
RUMECODE_WEB_ORIGIN=http://localhost:18080 \
pnpm --filter @rumecode/api dev

RUMECODE_WORKSPACE_ROOT="$RUMECODE_DATA_DIR/workspaces" \
pnpm --filter @rumecode/runner dev

RUMECODE_API_INTERNAL_URL=http://127.0.0.1:18081 \
pnpm --filter @rumecode/web dev
```

The Web UI is served at `http://localhost:18080`. The runner reads
`RUMECODE_RUNNER_SECRET_FILE` (default: `$RUMECODE_DATA_DIR/runner-token`) and waits
for the API to create it on first start.

On macOS, Docker Compose is the recommended way to run the runner because the sandbox
relies on Linux namespaces via `bubblewrap`.

## Configuration

All configuration is optional; see [.env.example](.env.example) and the
[configuration guide](docs/en/configuration.md).

| Variable | Default | Description |
| --- | --- | --- |
| `RUMECODE_PORT` | `18080` | Published Web UI port (Compose) |
| `RUMECODE_LOG_LEVEL` | `info` | Log level |
| `RUMECODE_COOKIE_SECURE` | `false` | Set `true` only when serving over HTTPS |
| `RUMECODE_TRUST_PROXY` | `false` | Trust `X-Forwarded-*` from a reverse proxy |
| `RUMECODE_SESSION_DAYS` | `30` | Session lifetime in days |
| `RUMECODE_WEB_ORIGIN` | `http://localhost:18080` | First-party origin for CSRF checks |
| `TZ` | `UTC` | Container timezone |
| `RUMECODE_DATA_DIR` | `./data` | Local API/runner data directory |
| `RUMECODE_DB_PATH` | `$RUMECODE_DATA_DIR/rumecode.db` | SQLite database path |
| `RUMECODE_MASTER_KEY_PATH` | `$RUMECODE_DATA_DIR/secrets/master.key` | Encryption key file |
| `RUMECODE_RUNNER_URL` | `http://127.0.0.1:18082` | Internal runner URL used by the API |
| `RUMECODE_API_INTERNAL_URL` | `http://127.0.0.1:18081` | API URL used by the Web proxy |
| `RUMECODE_WORKSPACE_ROOT` | `$RUMECODE_DATA_DIR/workspaces` | Runner project root |
| `RUMECODE_TERMINAL_SHELL` | `/bin/bash` | Shell inside terminals |
| `RUMECODE_UPDATE_REPOSITORY` | `suzz-u/RumeCode` | GitHub `owner/name` used for update checks and releases |

## Security notes

- API keys and custom header values are encrypted at rest with AES-256-GCM. The browser
  only ever receives a masked suffix; keys never go to `/api/data/export`.
- AI file tools never see `.env*` (except examples), private keys, `.ssh`, `.npmrc`,
  cloud credentials, `secrets.*` and similar files, even if a project ignores file says
  otherwise.
- Commands and terminals run as an unprivileged user in a mount, PID, IPC and UTS
  namespace with only the current project bind-mounted at `/workspace`, and
  `/runner-secret` and `/secrets` masked.
- API and runner require the internal service token; sessions are HTTP-only cookies.

Please report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).

## v0.1.0-alpha limitations

- Checkpoints capture file operations only, not shell commands or Git operations. Manual
  snapshot restore protects changes made through the file UI; edits made from a terminal
  or external commands are not tracked as user edits.
- `/redo` is unavailable.
- Push and Pull are manual only (no force push; Pull is fast-forward only and requires a
  clean worktree). Authentication uses the repository's configured Git credentials or
  remote URL, and authentication errors are shown as-is in the Push/Pull error toast.
- Provider limits exist only for OpenKodo, DeepSeek and OpenRouter.
- Terminals reconnect automatically within a 60-second grace period and resume the
  same session. If the runner itself restarts, terminal processes end.
- Development server ports are not published by Compose; preview a URL manually in the
  Web panel.
- The portable edition needs Node.js 22.12+ on the host and network access on first run
  to install dependencies. Its updater replaces application files only in packaged
  portable releases; source checkouts are updated with git.
- Command and terminal sandboxing in the portable edition requires Linux with
  `bubblewrap`; on other systems only the file/chat features are available.

See [PROGRESS.md](PROGRESS.md) for the complete, up-to-date list and next steps.

## Documentation

- [Setup guide](docs/en/setup.md)
- [Portable edition and updates](docs/en/portable.md)
- [Configuration](docs/en/configuration.md)
- [Providers](docs/en/providers.md)
- [Security](docs/en/security.md)
- [Architecture](ARCHITECTURE.md)
- [Roadmap](ROADMAP.md)
- [Contributing](CONTRIBUTING.md)
- [Progress / known gaps](PROGRESS.md)
- [Changelog](CHANGELOG.md)

Japanese documentation: [README.md](README.md), [docs/ja/setup.md](docs/ja/setup.md).

## License

RumeCode Restricted License — see [LICENSE](LICENSE).
