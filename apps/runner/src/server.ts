import fs from 'node:fs/promises';
import { loadRunnerConfig } from '@rumecode/config';
import { redactSecrets } from '@rumecode/security';
import { buildRunnerApp } from './app';
import { checkSandboxAvailability } from './sandbox';

const TOKEN_WAIT_TIMEOUT_MS = 60_000;
const TOKEN_POLL_MS = 250;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForRunnerToken(filePath: string): Promise<string> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < TOKEN_WAIT_TIMEOUT_MS) {
    try {
      const content = (await fs.readFile(filePath, 'utf8')).trim();
      if (content.length >= 32) return content;
    } catch {
      // The API process creates the token; keep waiting.
    }
    await sleep(TOKEN_POLL_MS);
  }
  throw new Error(`Timed out waiting for the runner token at ${filePath}`);
}

async function main(): Promise<void> {
  const config = loadRunnerConfig();
  const token = await waitForRunnerToken(config.tokenFile);
  const sandbox = checkSandboxAvailability();

  const app = await buildRunnerApp({
    config,
    token,
    sandboxAvailable: sandbox.available,
    sandboxMessage: sandbox.message,
  });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'shutting down runner');
    await app.close().catch(() => undefined);
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ port: config.port, host: config.host });
  if (!sandbox.available) {
    app.log.warn(
      { message: redactSecrets(sandbox.message ?? 'sandbox unavailable', [token]) },
      'project sandbox unavailable; command and terminal endpoints will fail instead of running on the host',
    );
  }
  app.log.info(
    { port: config.port, workspaceRoot: config.workspaceRoot, sandbox: sandbox.available },
    'runner listening',
  );
}

main().catch((error) => {
  const message =
    error instanceof Error
      ? redactSecrets(error.message)
      : 'Runner failed to start';
  console.error(`RumeCode runner failed: ${message}`);
  process.exit(1);
});
