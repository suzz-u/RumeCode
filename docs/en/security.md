# Security guide

This is the operator-facing summary. The full policy, reporting instructions and
limitations are in [SECURITY.md](../../SECURITY.md).

## What protects your data

- **Password and sessions** — Argon2id password hashing; HTTP-only, SameSite=Lax
  session cookies (hash of the token is stored); secure cookies when
  `RUMECODE_COOKIE_SECURE=true`; rate limiting on login, setup and password changes;
  changing the password invalidates other sessions while keeping the current one, and
  active sessions can be listed and revoked individually in Settings;
  same-origin checks for state-changing requests.
- **API keys** — encrypted at rest with AES-256-GCM using a master key stored
  outside the database. The browser only sees the last four characters; exports do
  not include keys; provider errors are redacted.
- **Custom headers and proxy** — custom header values are encrypted; only their
  names are returned to the browser.
- **AI file access** — paths must stay inside the project; symlink escapes are
  blocked. Secret files (`.env*` except examples, keys, credentials, `.ssh`, cloud
  config, `secrets.*`) are always hidden from AI tools regardless of project ignore
  files.
- **Command sandbox** — commands and terminals run under `bubblewrap` as an
  unprivileged user in new user, PID, IPC and UTS namespaces, with the host root
  read-only, only the current project mounted at `/workspace`, and
  `/runner-secret` and `/secrets` masked. If the sandbox is unavailable, execution
  fails with `SANDBOX_UNAVAILABLE`; there is no host fallback.
- **Service boundary** — the runner requires the shared service token on every
  route. In Compose, neither the API nor the runner port is published; the browser
  goes through the Web proxy.
- **Archives** — ZIP imports validate entries against Zip Slip and symlink escapes
  and enforce entry-count and size limits.
- **Checkpoints** — restoring a checkpoint skips files you changed after the
  snapshot and reports the conflicts. Manual snapshots record changes made through file
  UI operations in the runner's state directory.

## Deployment checklist

1. Serve over HTTPS when the UI is reachable beyond localhost.
2. Set `RUMECODE_COOKIE_SECURE=true` and `RUMECODE_WEB_ORIGIN` to the exact public
   origin.
3. Set `RUMECODE_TRUST_PROXY=true` only behind a trusted proxy that overwrites
   `X-Forwarded-*` headers.
4. Publish only the Web port. Keep the API and runner internal.
5. Protect the `rumecode-secrets` and `rumecode-runner-secret` volumes; back up
   data and secrets together.
6. Keep the base image and dependencies updated.
7. Treat the sandbox as sharing the runner container's network: commands can reach
   services on the Docker network. Do not place sensitive services on that network
   without additional controls.

## Known limitations in `0.1.0-alpha`

- No network namespace isolation for sandboxed commands.
- Rate limits are in-process and reset with the API.
- Secret filtering for project files is pattern-based; files are readable if they do
  not match mandatory secret patterns.
- Only one administrator account exists; roles and API tokens are planned.
