import { loadApiConfig } from '@rumecode/config';
import { openDatabase } from '@rumecode/database';
import {
  loadOrCreateMasterKey,
  loadOrCreateRunnerToken,
  redactSecrets,
} from '@rumecode/security';
import { APP_NAME, APP_VERSION } from '@rumecode/shared';
import { buildApiApp } from './app';
import { buildAppContext } from './context';
import { ChatEventBus } from './lib/event-bus';
import { RunnerClient } from './lib/runner-client';

async function main(): Promise<void> {
  const config = loadApiConfig();
  const database = openDatabase(config.dbPath);
  const masterKey = loadOrCreateMasterKey(config.masterKeyPath);
  const runnerToken = loadOrCreateRunnerToken(config.runnerTokenPath);
  const events = new ChatEventBus();
  const runner = new RunnerClient(config.runnerUrl, runnerToken);
  const context = buildAppContext({
    config,
    db: database.db,
    masterKey,
    runnerToken,
    runner,
    events,
  });

  context.auth.cleanupExpiredSessions();
  context.agent.recoverInterruptedRuns();

  const app = await buildApiApp(context);

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, 'shutting down api');
    try {
      await app.close();
    } catch {
      // Best effort shutdown.
    }
    events.clearAll();
    database.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ port: config.port, host: config.host });
  app.log.info(
    {
      port: config.port,
      name: APP_NAME,
      version: APP_VERSION,
      db: config.dbPath,
    },
    'api listening',
  );
}

main().catch((error) => {
  const message =
    error instanceof Error ? redactSecrets(error.message) : 'API failed to start';
  console.error(`RumeCode API failed: ${message}`);
  process.exit(1);
});
