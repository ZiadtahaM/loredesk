import { type Clock, systemClock } from "../clock.js";
import { loadBundledMigrations, migrate } from "./migrate.js";
import { openSqliteStorage } from "./sqlite.js";
import type { Storage } from "./types.js";

export interface OpenDatabaseOptions {
  path?: string;
  clock?: Clock;
}

/** Opens a SQLite desk and applies pending migrations (done at every startup). */
export async function openDatabase(options: OpenDatabaseOptions = {}): Promise<Storage> {
  const storage = openSqliteStorage(options.path === undefined ? {} : { path: options.path });
  const clock = options.clock ?? systemClock;
  try {
    await migrate(storage, await loadBundledMigrations(), () => clock.now());
  } catch (error) {
    await storage.close();
    // Node 22.13–22.15 ship node:sqlite without FTS5; say so instead of a bare SQL error.
    if (error instanceof Error && /no such module: fts5/.test(error.message)) {
      throw new Error(
        `This Node.js build (${process.version}) has node:sqlite without FTS5. Loredesk needs Node 22.16+ (or 24+).`,
        { cause: error },
      );
    }
    throw error;
  }
  return storage;
}
