import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { migrations } from './migrations';
import { databaseSchema, type DatabaseSchema } from './schema';

export type RumeDatabase = BetterSQLite3Database<DatabaseSchema>;

export interface DatabaseHandle {
  db: RumeDatabase;
  sqlite: Database.Database;
  close: () => void;
}

interface MigrationRow {
  id: string;
}

export function openDatabase(dbPath: string): DatabaseHandle {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const sqlite = new Database(dbPath);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('synchronous = NORMAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');
  sqlite.pragma('temp_store = MEMORY');

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS _rumecode_migrations (
      id TEXT PRIMARY KEY NOT NULL,
      applied_at INTEGER NOT NULL
    );
  `);

  const applied = new Set(
    sqlite
      .prepare('SELECT id FROM _rumecode_migrations ORDER BY id')
      .all()
      .map((row) => (row as MigrationRow).id),
  );

  const applyMigration = sqlite.transaction((id: string, sql: string) => {
    sqlite.exec(sql);
    sqlite
      .prepare('INSERT INTO _rumecode_migrations (id, applied_at) VALUES (?, ?)')
      .run(id, Date.now());
  });

  for (const migration of migrations) {
    if (!applied.has(migration.id)) {
      applyMigration(migration.id, migration.sql);
    }
  }

  const db = drizzle(sqlite, { schema: databaseSchema });

  return {
    db,
    sqlite,
    close: () => {
      try {
        sqlite.pragma('wal_checkpoint(TRUNCATE)');
      } catch {
        // A best-effort checkpoint; closing the database still succeeds.
      }
      sqlite.close();
    },
  };
}
