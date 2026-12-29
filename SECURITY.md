# Security Policy

## Supported versions

| Version | Supported |
| --- | --- |
| `0.1.0-alpha` | Yes (alpha) |

## Reporting a vulnerability

Please report security issues **privately** — do not open a public issue with exploit
details before a fix is available.

Use the repository's GitHub **Security → Report a vulnerability** (private security
advisory) form on the RumeCode repository. Include:

- the affected version and deployment method (Compose or local development),
- a description of the issue and its impact,
- reproduction steps or a proof of concept,
- any suggested fix or mitigation.

You will receive an acknowledgement when the report is reviewed. Please keep the report
confidential until a fix or advisory is published.

## Security model

### Secrets and API keys

- Provider API keys and custom header values are encrypted with AES-256-GCM using a
  master key stored outside the database (`RUMECODE_MASTER_KEY_PATH`, default
  `/secrets/master.key` in Compose).
- The browser only receives `hasApiKey`, `apiKeyLast4` and custom header **names**.
  Plaintext keys are never sent back to the browser.
- API keys are excluded from `/api/data/export` and from logs. Provider error details
  are redacted against the key and custom header values before they are stored or
  returned.
- The master key is created with restrictive permissions. Back it up with the data
  volume: losing it makes saved keys unrecoverable; leaking it compromises saved keys.

### Authentication and sessions

- The administrator password is hashed with Argon2id.
- Session cookies are `HttpOnly`, `SameSite=Lax`, scoped to `/`, and use the `Secure`
  flag when `RUMECODE_COOKIE_SECURE=true`. Only a SHA-256 hash of the session token is
  stored in SQLite.
- Changing the password requires the current password (verified with Argon2id) and is
  rate limited; it keeps the current session and invalidates all other sessions. Other
  sessions can be listed and signed out individually, or all at once, from Settings
  without changing the password. Session listings never return tokens or hashes, and
  password values and hashes are never returned by the API or written to logs.
- Login attempts and setup are rate limited; failed logins use a generic error message.
- State-changing API requests from a browser must come from the configured first-party
  origin (`RUMECODE_WEB_ORIGIN`); cross-origin requests are rejected. Only enable
  `RUMECODE_TRUST_PROXY=true` behind a reverse proxy that sets `X-Forwarded-*`
  correctly.

### Service-to-service authentication

- The API and runner share a generated random token. The runner authenticates
  `x-rumecode-runner-token` using a timing-safe comparison and refuses to start without
  the token file.
- In Compose the runner token and master key live in separate named volumes. Only the
  Web UI port is published; the API and runner ports are internal to the Compose
  network.

### Execution isolation

- Commands and terminals run inside `bubblewrap` as an unprivileged user with new user,
  PID, IPC and UTS namespaces.
- The host root is read-only inside the sandbox; only the **current** project is
  bind-mounted read-write at `/workspace`. Other projects on the same runner are not
  mounted.
- `/runner-secret` and `/secrets` are masked inside the sandbox, and the environment is
  scrubbed of RumeCode secrets and common proxy variables.
- `HOME` and temporary directories inside the sandbox point at a per-command temporary
  directory.
- If `bwrap` is unavailable, command and terminal requests fail with
  `SANDBOX_UNAVAILABLE`. The runner never falls back to executing on the host.
- Compose grants the runner `seccomp:unconfined` and `no-new-privileges:true`, with
  all capabilities dropped, so unprivileged user namespaces can be created inside the
  container. The API container does not need `seccomp:unconfined`.

### Updates

- The in-app update check calls `https://api.github.com/repos/<repository>/releases/latest`
  with only a `User-Agent` header. It sends no API keys, cookies, prompts or project
  data, and it never downloads or runs code. Results are cached in memory for 10
  minutes and the route is rate limited.
- The portable updater downloads release archives and `SHA256SUMS.txt` only from the
  GitHub Release assets of the configured repository and verifies the SHA-256 checksum
  when `SHA256SUMS.txt` lists the archive. It replaces application files only after the
  archive manifest version matches the release, and never touches the `data/` folder.
- The portable edition binds the API and runner to `127.0.0.1` and the Web UI to
  `127.0.0.1` by default. Using `--host 0.0.0.0` exposes the Web UI to the network;
  configure HTTPS/reverse proxy settings for that case. The master key lives in
  `data/secrets/master.key` (directory mode 0700), so protect and back up that folder.
- The update repository must be public; set `RUMECODE_UPDATE_REPOSITORY` to your fork
  if needed.

### Project filesystem

- Project IDs and paths are validated; traversal (`..`), absolute paths and symlink
  escapes outside the project root are rejected.
- File tools hide mandatory secret files regardless of project ignore files:
  `.env*` (except `.env.example`, `.env.sample`, `.env.template`), `*.pem`, `*.key`,
  `*.p12`, `*.pfx`, SSH keys and `.ssh/`, `.npmrc`, `.pypirc`, `.netrc`,
  `.git-credentials`, `.aws/`, `.kube/config`, service account JSON files and
  `secrets.yaml|yml|json`.
- ZIP import checks for Zip Slip, symlink entries, entry count and uncompressed size
  limits.
- Checkpoint restore skips files the user modified after the snapshot (manual snapshots
  track file UI operations in the runner state directory) and reports conflicts.

## Operator guidance

- Serve RumeCode over HTTPS and set `RUMECODE_COOKIE_SECURE=true` when exposed beyond
  localhost.
- Keep `RUMECODE_TRUST_PROXY=false` unless a trusted reverse proxy is in front of the
  Web UI, and restrict access to the published Web port.
- Restrict filesystem permissions on the `rumecode-secrets` and
  `rumecode-runner-secret` volumes; do not mount them into untrusted containers.
- The sandbox shares the runner container's network. Commands can reach the API,
  database and other internal network services. Run untrusted code only if you are
  comfortable with that, and do not publish the API or runner ports.
- Run the runner on a host or container with no sensitive mounts other than the
  workspace volume.
- Keep Docker and the base images updated; rebuild regularly to pick up Node.js and
  dependency security fixes.

## Known limitations in `0.1.0-alpha`

- No network namespace isolation for sandboxed commands; they use the runner
  container's network.
- The API and runner run as the same UID in Compose; the service token is the boundary
  between them.
- Secret redaction is pattern-based, so project files that do not match the mandatory
  secret patterns may still be readable by AI tools if the user includes them.
- Rate limits are in-process and reset when the API restarts.
