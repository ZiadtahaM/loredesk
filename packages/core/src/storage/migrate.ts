import { readdir, readFile } from "node:fs/promises";
import type { Storage } from "./types.js";

export interface Migration {
  /** File name without extension, e.g. "001_init". Ordered lexicographically. */
  id: string;
  sql: string;
}

const MIGRATION_FILE = /^\d{3}_[a-z0-9_]+\.sql$/;

/** Reads the numbered SQL files shipped in ./migrations. */
export async function loadBundledMigrations(): Promise<Migration[]> {
  const dir = new URL("./migrations/", import.meta.url);
  const names = (await readdir(dir)).filter((name) => MIGRATION_FILE.test(name)).sort();
  return Promise.all(
    names.map(async (name) => ({
      id: name.slice(0, -".sql".length),
      sql: await readFile(new URL(name, dir), "utf8"),
    })),
  );
}

/**
 * Applies migrations that are not recorded yet, each in its own transaction.
 * Re-running is a no-op. Returns the ids applied by this call.
 */
export async function migrate(
  storage: Storage,
  migrations: readonly Migration[],
  now: () => string,
): Promise<string[]> {
  await storage.exec(
    "CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)",
  );
  const rows = await storage.all<{ id: string }>("SELECT id FROM schema_migrations");
  const done = new Set(rows.map((row) => row.id));
  const applied: string[] = [];
  for (const migration of [...migrations].sort((a, b) => a.id.localeCompare(b.id))) {
    if (done.has(migration.id)) continue;
    await storage.transaction(async (tx) => {
      await tx.exec(migration.sql);
      await tx.run("INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)", [
        migration.id,
        now(),
      ]);
    });
    applied.push(migration.id);
  }
  return applied;
}
