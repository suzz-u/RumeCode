# Setup guide

This guide covers a Docker Compose deployment and local development. To run RumeCode
without Docker, see the [portable guide](portable.md).

## Requirements

- Linux host with Docker Engine and Compose v2 (Docker Desktop with Linux containers
  also works).
- For local development: Node.js 22.12+ (Node 24 recommended), pnpm 12.30.1 and
  `bubblewrap` on Linux.

## Docker Compose

1. Review the optional environment settings:

   ```bash
   cp .env.example .env
   ```

   The defaults work on a local machine at `http://localhost:18080`. See
   [configuration](configuration.md) before exposing the instance to a network.

2. Build and start:

   ```bash
   docker compose up -d --build
   ```

   The first build runs `pnpm install --no-frozen-lockfile` because a lockfile is not
   committed yet. The API and runner are not published; only the Web port `18080` is.

3. Check status if needed:

   ```bash
   docker compose ps
   docker compose logs -f api runner
   ```

4. Open `http://localhost:18080` and complete the setup wizard:
   - **Language** — English or Japanese for the interface.
   - **Administrator** — username and password (at least 10 characters). The password
     is hashed with Argon2id.
   - **Theme** — dark (default), light, or follow the system.
   - **AI provider** — choose a preset, enter your API key and Base URL, and run the
     connection test. This step can be skipped and configured later in Settings.
   - **Model** — pick a discovered model or enter its ID manually. Set the context
     window, max output tokens, tool calling and image input support.
   - **Workspace** — name the workspace and choose the AI response language.
   - **Done** — sign in with the administrator account.

5. Create a project (or clone/import one), open a chat, and select a model. The AI's
   file changes happen in the project workspace and can be reviewed in the Diff tab.

### What is created

- `rumecode-data`: SQLite database (`/data/rumecode.db`) with users, chats, usage
  and settings.
- `rumecode-secrets`: encryption master key (`/secrets/master.key`).
- `rumecode-runner-secret`: shared API ↔ runner token (`/runner-secret/token`).
- `rumecode-projects`: project files (`/workspace` in the runner).

Back up the data and secrets volumes together: without the master key, saved API
keys cannot be decrypted.

### Stopping and resetting

```bash
docker compose down          # stop, keep data
docker compose down -v       # stop and delete all volumes (full reset)
```

## Local development

```bash
pnpm install --no-frozen-lockfile
pnpm typecheck
pnpm test
pnpm lint
```

Run the three services with a shared data directory:

```bash
export RUMECODE_DATA_DIR="$PWD/.rumecode-dev"

RUMECODE_RUNNER_URL=http://127.0.0.1:18082 \
RUMECODE_WEB_ORIGIN=http://localhost:18080 \
pnpm --filter @rumecode/api dev

RUMECODE_WORKSPACE_ROOT="$RUMECODE_DATA_DIR/workspaces" \
pnpm --filter @rumecode/runner dev

RUMECODE_API_INTERNAL_URL=http://127.0.0.1:18081 \
pnpm --filter @rumecode/web dev
```

The Web UI runs at `http://localhost:18080`. The API creates the master key and
runner token on first start; the runner waits for the token file to appear.

On macOS, use Docker Compose: the runner's command and terminal sandbox relies on
Linux namespaces provided by `bubblewrap`.

## Troubleshooting

- **The Web UI shows "The RumeCode API is not reachable yet"** — the API is still
  starting or stopped. Check `docker compose logs api`. The Web server returns this
  message for `/api/*` requests when it cannot reach the API.
- **The setup page cannot load** — check that port `18080` is free (`RUMECODE_PORT`
  changes the published port) and that `docker compose ps` reports healthy services.
- **Commands fail with `SANDBOX_UNAVAILABLE`** — `bwrap` is missing or cannot create
  user namespaces. In Compose the runner image includes `bubblewrap` and is granted
  `seccomp:unconfined`; on a host that blocks unprivileged user namespaces (for
  example some Ubuntu 24.04+ configurations or hardened kernels), allow them for
  Docker or use a Linux host that permits them. RumeCode never falls back to running
  on the host.
- **Terminal says the sandbox is unavailable** — same as above.
- **Provider test fails** — check the Base URL exactly as documented by the provider
  and that the API key is valid. Error messages distinguish authentication, rate
  limit, credits, missing model, unreachable host and server errors.
- **Sign-in keeps redirecting** — if you serve over HTTPS behind a reverse proxy, set
  `RUMECODE_COOKIE_SECURE=true` and `RUMECODE_TRUST_PROXY=true`, and set
  `RUMECODE_WEB_ORIGIN` to the exact public origin.
- **"Too many attempts"** — login and setup are rate limited; wait a minute.
