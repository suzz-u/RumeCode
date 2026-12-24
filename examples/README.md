# Examples

## Acceptance scenario: build a working ToDo app

This is the `v0.1.0-alpha` acceptance scenario. It requires a running RumeCode
instance with a configured provider and model (see the [setup guide](../docs/en/setup.md)).

1. **Start RumeCode**

   ```bash
   cp .env.example .env
   docker compose up -d --build
   ```

   Without Docker, run `node portable/start.mjs` from the repository (or `start.sh` /
   `start.cmd` from an extracted portable release); see
   [the portable guide](../docs/en/portable.md). Data then lives in `portable-data/`
   or `data/`.

   Open `http://localhost:18080`, complete the setup wizard with your own provider
   key, and sign in.

2. **Create a project**

   In the sidebar open **Projects → New project** and name it `todo-demo` (or clone
   a repository). Open a new chat for the project and select the model you created.

3. **Ask the agent to build the app**

   Copy this prompt into the chat:

   ```text
   Build a working ToDo app in this project.

   Requirements:
   - A single-page web app with a polished, accessible UI in a dark theme.
   - Add a task, mark it complete, edit it, delete it, and filter all/active/done.
   - Save tasks in localStorage so they survive a reload.
   - Keyboard friendly, responsive on mobile, no console errors.
   - Add automated tests for the task logic, and a short README with run instructions.
   - Run the tests yourself and fix any failures before finishing.

   First inspect the project, then create the files, run the tests, and tell me how
   to preview the app.
   ```

4. **Watch the agent work**

   The agent uses tools to inspect the project, create files, run tests and report
   back. In **Agent** mode it asks for approval before file changes according to your
   permission policy; in **Auto** mode ordinary actions run within the policy while
   guarded actions still need approval.

5. **Verify the result**

   - **Diff tab** — review the files the agent created or changed.
   - **Terminal** — run the app or tests yourself in the sandboxed terminal.
   - **Preview tab** — open the generated HTML entry file to see the ToDo app.
   - **Web tab** — if you start a local dev server and can reach it, enter its URL to
     preview it. (Compose does not publish dev-server ports automatically.)
   - **Tasks tab** — check the agent's plan progress.
   - **Usage** — verify that tokens, estimated cost and requests were recorded for
     the chat.
   - **Checkpoints** — restore the checkpoint created before the AI edits and confirm
     that files you changed yourself after the snapshot are preserved.

6. **Confirm the app still works after reload**

   Open the app preview again, add a task, reload, and confirm the task is still
   there (localStorage persistence).

## What to look for

- No hardcoded model names: the model was selected from what your provider returned
  or what you entered.
- API keys never appear in the browser network responses, in project files or in
  exports.
- The agent's edits are visible as a diff and can be restored from a checkpoint.
- If the sandbox cannot start, commands fail with `SANDBOX_UNAVAILABLE` instead of
  running on the host.

If any step fails, see the troubleshooting section in the
[setup guide](../docs/en/setup.md) and record the result in
[PROGRESS.md](../PROGRESS.md).
