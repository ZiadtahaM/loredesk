import { readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

export interface ServerDiscoveryInfo {
  url: string;
  pid: number;
  db: string;
}

export interface FindRunningServerOptions {
  dbPath?: string;
  url?: string;
  port?: number;
  timeoutMs?: number;
}

const DEFAULT_PROBE_TIMEOUT_MS = 500;

/** Sidecar discovery file written next to a file-backed SQLite database while a server runs. */
export function discoveryFilePath(dbPath: string): string | undefined {
  if (dbPath === ":memory:") return undefined;
  return `${resolve(dbPath)}.server.json`;
}

export async function writeServerDiscovery(
  dbPath: string,
  info: ServerDiscoveryInfo,
): Promise<void> {
  const path = discoveryFilePath(dbPath);
  if (!path) return;
  await writeFile(path, `${JSON.stringify(info, null, 2)}\n`, "utf8");
}

export async function removeServerDiscovery(dbPath: string, expectedUrl?: string): Promise<void> {
  const path = discoveryFilePath(dbPath);
  if (!path) return;
  try {
    if (expectedUrl !== undefined) {
      const current = JSON.parse(await readFile(path, "utf8")) as Partial<ServerDiscoveryInfo>;
      if (current.url !== expectedUrl || current.pid !== process.pid) return;
    }
    await rm(path, { force: true });
  } catch {
    // Ignore missing or concurrently removed discovery files.
  }
}

/** Checks `/api/v1/health` and optionally verifies the server owns the expected database file. */
export async function probeServerHealth(
  url: string,
  expectedDb?: string,
  timeoutMs: number = DEFAULT_PROBE_TIMEOUT_MS,
): Promise<boolean> {
  const base = url.replace(/\/+$/, "");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  try {
    const res = await fetch(`${base}/api/v1/health`, {
      method: "GET",
      signal: controller.signal,
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { ok?: unknown; db?: unknown };
    if (data.ok !== true) return false;
    if (expectedDb !== undefined && expectedDb !== ":memory:") {
      return typeof data.db === "string" && resolve(data.db) === resolve(expectedDb);
    }
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Finds a live Loredesk HTTP server serving the target database, checking:
 * 1. Explicit `url` (if provided)
 * 2. `<dbPath>.server.json` sidecar written by a running server
 * 3. `http://127.0.0.1:<port>` (when `port` is given)
 */
export async function findRunningServer(
  options: FindRunningServerOptions,
): Promise<string | undefined> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
  if (options.url !== undefined) {
    const normalized = options.url.replace(/\/+$/, "");
    return (await probeServerHealth(normalized, undefined, timeoutMs)) ? normalized : undefined;
  }

  const dbPath = options.dbPath;
  if (dbPath && dbPath !== ":memory:") {
    const sidecar = discoveryFilePath(dbPath);
    if (sidecar) {
      try {
        const parsed = JSON.parse(await readFile(sidecar, "utf8")) as Partial<ServerDiscoveryInfo>;
        if (typeof parsed.url === "string") {
          const normalized = parsed.url.replace(/\/+$/, "");
          if (await probeServerHealth(normalized, dbPath, timeoutMs)) {
            return normalized;
          }
        }
      } catch {
        // Missing or stale discovery file.
      }
    }
  }

  if (options.port !== undefined) {
    const candidate = `http://127.0.0.1:${options.port}`;
    if (await probeServerHealth(candidate, dbPath, timeoutMs)) {
      return candidate;
    }
  }

  return undefined;
}
