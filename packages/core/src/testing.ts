import { createFakeClock, type FakeClock } from "./clock.js";
import { ChangeService } from "./concepts/change-service.js";
import { loadBundledMigrations, migrate } from "./storage/migrate.js";
import { openSqliteStorage } from "./storage/sqlite.js";
import type { Storage } from "./storage/types.js";

export interface TestDesk {
  storage: Storage;
  clock: FakeClock;
  changes: ChangeService;
}

/** In-memory desk with a fake clock, for tests. */
export async function createTestDesk(start = "2026-12-01T09:00:00.000Z"): Promise<TestDesk> {
  const storage = openSqliteStorage();
  const clock = createFakeClock(start);
  await migrate(storage, await loadBundledMigrations(), clock.now);
  return { storage, clock, changes: new ChangeService({ storage, clock }) };
}

/** Runs fn and returns the LoredeskError code it throws, or undefined. */
export async function errorCode(fn: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await fn();
  } catch (error) {
    return (error as { code?: string }).code ?? "UNKNOWN";
  }
  return undefined;
}
