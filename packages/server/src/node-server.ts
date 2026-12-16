import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { serve } from "@hono/node-server";
import { type AgentWriteMode, type Clock, type Desk, openDesk } from "@loredesk/core";
import type { Hono } from "hono";
import { createApp } from "./app.js";
import { removeServerDiscovery, writeServerDiscovery } from "./discovery.js";

export interface StartNodeServerOptions {
  /** Existing desk to serve. When omitted, opens `dbPath`. */
  desk?: Desk;
  /** SQLite file path or ':memory:' (default ':memory:' when desk is provided, else './lore.db'). */
  dbPath?: string;
  host?: string;
  port?: number;
  clock?: Clock;
  agentWrites?: AgentWriteMode;
  defaultActor?: string;
  /** Directory containing built static web UI (`index.html`), or `false` to disable. */
  uiDir?: string | false;
  /** Write `<dbPath>.server.json` for single-writer stdio MCP discovery (default true for file DBs). */
  writeDiscovery?: boolean;
}

export interface RunningNodeServer {
  readonly url: string;
  readonly host: string;
  readonly port: number;
  readonly dbPath: string;
  readonly desk: Desk;
  readonly app: Hono;
  close(): Promise<void>;
}

/**
 * Starts the Loredesk HTTP server (Hono on Node) and registers its discovery file
 * so `loredesk mcp` processes proxy to it instead of opening a second SQLite writer.
 */
export async function startNodeServer(
  options: StartNodeServerOptions = {},
): Promise<RunningNodeServer> {
  const host = options.host ?? "127.0.0.1";
  const requestedPort = options.port ?? 4747;
  const rawDbPath = options.dbPath ?? (options.desk ? ":memory:" : "./lore.db");
  const dbPath = rawDbPath === ":memory:" ? ":memory:" : resolve(rawDbPath);

  const ownsDesk = options.desk === undefined;
  const desk =
    options.desk ??
    (await openDesk({
      path: dbPath,
      ...(options.clock !== undefined ? { clock: options.clock } : {}),
      ...(options.agentWrites !== undefined ? { agentWrites: options.agentWrites } : {}),
    }));

  const app = createApp({
    desk,
    dbPath,
    ...(options.defaultActor !== undefined ? { defaultActor: options.defaultActor } : {}),
    ...(options.uiDir !== undefined ? { uiDir: options.uiDir } : {}),
  });

  const stopSweep = desk.scratch.startSweep();

  let server: ReturnType<typeof serve>;
  let actualPort: number;
  try {
    const started = await new Promise<{ server: ReturnType<typeof serve>; port: number }>(
      (resolvePromise, rejectPromise) => {
        const s = serve(
          { fetch: app.fetch, hostname: host, port: requestedPort },
          (info: AddressInfo) => {
            resolvePromise({ server: s, port: info.port });
          },
        );
        s.on("error", rejectPromise);
      },
    );
    server = started.server;
    actualPort = started.port;
  } catch (error) {
    stopSweep();
    if (ownsDesk) await desk.close();
    throw error;
  }

  const url = `http://${host}:${actualPort}`;
  const useDiscovery = (options.writeDiscovery ?? true) && dbPath !== ":memory:";
  if (useDiscovery) {
    await writeServerDiscovery(dbPath, { url, pid: process.pid, db: dbPath });
  }

  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    stopSweep();
    if (useDiscovery) {
      await removeServerDiscovery(dbPath, url);
    }
    await new Promise<void>((resolveClose) => {
      server.close(() => resolveClose());
      if ("closeAllConnections" in server && typeof server.closeAllConnections === "function") {
        server.closeAllConnections();
      }
    });
    if (ownsDesk) {
      await desk.close();
    }
  };

  return { url, host, port: actualPort, dbPath, desk, app, close };
}
