# Portable edition and updates

The portable edition runs RumeCode without Docker. Everything — database, secrets,
projects and logs — stays inside one folder, and a single launcher starts the API,
runner and Web UI.

## Requirements

- Node.js **22.12 or newer** (Node 24 recommended) on the machine that runs RumeCode.
- Network access on the first run, because dependencies are installed automatically
  with `pnpm` (falling back to Corepack, then `npx pnpm@12.30.1`).
- For commands and terminals inside the sandbox: Linux with `bubblewrap` (`bwrap`)
  installed. Without it, RumeCode never falls back to running on the host; commands
  and terminals return `SANDBOX_UNAVAILABLE` and the other features keep working.

## Starting from a source checkout

```bash
node portable/start.mjs          # cross-platform
./portable/start.sh              # Linux / macOS (sh portable/start.sh if not executable)
portable\start.cmd               # Windows
```

On the first run the launcher installs dependencies if `node_modules` is missing, then
starts the three services, picks free ports (starting at 18080) and opens the browser at
`http://127.0.0.1:18080` unless `--no-open` is given.

## Starting from a packaged release

1. Download `rumecode-portable.zip` or `rumecode-portable.tar.gz` from the GitHub
   Releases page. `SHA256SUMS.txt` lists the archive checksums.
2. Extract the archive. You get a folder named `rumecode-portable/` containing
   `start.sh`, `start.cmd`, `start.mjs`, `update.mjs`, `portable.json` and `app/`.
3. Run `./start.sh` (Linux/macOS) or `start.cmd` (Windows). The first run installs
   dependencies inside `app/`; this needs network access.

Releases built by the Release workflow include the production Web build, so the Web UI
starts in production mode. When no `.next` build is present (for example a locally built
archive), the Web UI starts in Next.js development mode.

## Options

```text
-p, --port <port>      Web port (default: first free port from 18080)
    --host <host>      Web bind address (default: 127.0.0.1)
    --data-dir <dir>   Data directory (default: portable-data/ or data/)
    --no-open          Do not open the browser automatically
    --dev              Force Next.js development mode for the Web UI
    --production       Force production mode (requires a Web build)
    --no-update-check  Skip the background update check at startup
    --check-update     Check GitHub Releases and print the result
    --update           Update a packaged portable install (keeps data/)
-y, --yes              Confirm updates without asking
    --json             Output --check-update results as JSON
-v, --version          Print the version
-h, --help             Show help
```

When `--port` (or `RUMECODE_PORT`) is given explicitly and the port is busy, the
launcher fails with a clear message instead of choosing another port. Without it, the
launcher scans from 18080 upward. The API and runner always bind to `127.0.0.1` on
automatically chosen free ports; only the Web UI follows `--host`. Use `--host 0.0.0.0`
to make the instance reachable from the local network (and consider HTTPS /
`RUMECODE_COOKIE_SECURE=true` with a reverse proxy).

## Data layout

| Path | Contents |
| --- | --- |
| `portable-data/` (source) or `data/` (packaged) | All portable state |
| `rumecode.db` | SQLite database (users, chats, settings, usage, projects metadata) |
| `secrets/master.key` | AES-256-GCM key encrypting saved API keys (directory mode 0700) |
| `runner-token` | Shared API ↔ runner token |
| `workspaces/<projectId>/` | Project files |
| `uploads/` | Upload working directory |
| `logs/{api,runner,web}.log` | Service logs (rotated at startup above 5 MB) |
| `update-check.json` | Cached update check result (12 hours) |

Back up the data directory as a whole — without `secrets/master.key`, saved API keys
cannot be decrypted. Delete the folder (or use `--data-dir`) to reset the portable
edition.

## Sandbox availability

The launcher prints the sandbox status at startup.

- **Linux with `bwrap`**: commands and terminals run inside `bubblewrap` (read-only
  host root, only the current project mounted at `/workspace`, secrets masked). The
  runner verifies user namespaces at startup; if the host blocks them, commands report
  `SANDBOX_UNAVAILABLE`.
- **Linux without `bwrap`, macOS, Windows**: the launcher prints a warning. Chat,
  providers, file editing, previews, checkpoints, usage and updates work; commands and
  terminals return `SANDBOX_UNAVAILABLE`. There is no host fallback. For full command
  execution on macOS/Windows, use Docker Compose with Linux containers.

Set `RUMECODE_BWRAP_PATH` if `bwrap` is not at `/usr/bin/bwrap`.

## Updates

### In-app update check

Open **Settings → About → App updates** and choose **Check for updates**. The API asks
GitHub for the latest release of `RUMECODE_UPDATE_REPOSITORY` (default
`suzz-u/RumeCode`), compares it with the current version, and shows the release link,
notes and assets. The result is cached for 10 minutes. RumeCode also checks in the
background at startup and periodically, and shows a dismissible update banner with a
release notes link when a newer version is available. Nothing is downloaded or
installed by a check alone.

`--check-update` performs the same check from the terminal and prints the portable
archive links. It does not modify any files.

### Updating the portable release

In a packaged portable install, choose **Update now** in **Settings → About** or in the
update banner. The app downloads the release archive, verifies it against
`SHA256SUMS.txt` when present, replaces only the application files and restarts itself
automatically; `data/` and settings are kept, and download, checksum or write failures
show their reason. Docker and source installations are not replaced automatically and
show the appropriate update commands instead.

To update manually, stop RumeCode first (Ctrl+C in the launcher), then:

```bash
./start.sh --update          # Linux / macOS
start.cmd --update           # Windows
```

The updater:

1. Fetches the latest release and selects `rumecode-portable.tar.gz` (or `.zip` on
   Windows).
2. Downloads the archive and `SHA256SUMS.txt` when the release provides it, and
   verifies the SHA-256 checksum. If `SHA256SUMS.txt` is missing, it warns and
   continues; if the checksum does not match, it stops before changing anything.
3. Extracts the archive and checks `portable.json` (format and version) and
   `app/package.json`.
4. Replaces the application files and launchers inside the portable folder while
   keeping `data/`, any existing bundled `node/` runtime, and unknown user files.
5. Prints the result. Start RumeCode again with `start.sh` / `start.cmd`.

Use `--yes` in scripts and non-interactive shells. The updater never runs while
RumeCode is serving; on Windows, files may be locked if the app is still running.

### Source checkout

A source checkout is not replaced automatically. `start.sh --update` checks the latest
release and prints the version status, then reminds you to run:

```bash
git pull
pnpm install --no-frozen-lockfile
```

### Docker Compose

Update the checkout and rebuild:

```bash
git pull
docker compose up -d --build
```

### Configuration and forks

- `RUMECODE_UPDATE_REPOSITORY=owner/name` changes the GitHub repository used by the
  API, the launcher and the updater. The repository must be public because the update
  check does not send a token.
- Set `RUMECODE_PORTABLE_DISABLE_UPDATE_CHECK=1` or pass `--no-update-check` to skip
  the background check at startup.
- Maintainers publish releases by pushing a tag that matches `package.json`'s version
  prefixed with `v` (for example `v0.1.0-alpha`) or by pushing the `release` branch. The
  Release workflow builds the Web UI, runs `node scripts/build-portable.mjs`, creates
  `rumecode-portable.tar.gz`, `rumecode-portable.zip` and `SHA256SUMS.txt`, and attaches
  them to the GitHub Release.

## Building portable archives

```bash
pnpm install --no-frozen-lockfile
pnpm --filter @rumecode/web build     # optional: include a production Web build
node scripts/build-portable.mjs       # outputs dist/portable/
```

The script creates `dist/portable/rumecode-portable/` plus
`rumecode-portable.tar.gz`, `rumecode-portable.zip` (when `zip` or Windows `tar` is
available) and `SHA256SUMS.txt`. Use `--out <dir>` to change the output directory or
`--no-archives` to create only the staging folder.

## Troubleshooting

- **"Dependencies are not installed yet" then an install error** — install Node.js
  22.12+ and pnpm, or enable Corepack (`corepack enable`), then run the launcher again.
  An offline first run cannot install dependencies.
- **Port 18080 is already in use** — without `--port` the launcher picks the next free
  port and prints it. With an explicit `--port`, stop the other program or choose
  another port.
- **Commands fail with `SANDBOX_UNAVAILABLE`** — see [Sandbox availability](#sandbox-availability).
- **Update says no release was found** — the GitHub repository has no published release
  yet, or `RUMECODE_UPDATE_REPOSITORY` points at the wrong repository.
- **Update fails on Windows** — stop RumeCode first, then run `start.cmd --update`.
- **Logs** — see `logs/api.log`, `logs/runner.log` and `logs/web.log` inside the data
  directory.
