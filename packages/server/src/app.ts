import type { Desk } from "@loredesk/core";
import { Hono } from "hono";
import { DEFAULT_LOCAL_ACTOR } from "./actor.js";
import { handleMcpHttpRequest } from "./mcp/http.js";

export interface CreateAppOptions {
  desk: Desk;
  /** Database path reported by `/api/v1/health` for single-writer discovery. */
  dbPath?: string;
  defaultActor?: string;
  version?: string;
}

/**
 * Creates the Hono application hosting health, MCP Streamable HTTP (`/mcp`),
 * and (in T4.3) REST routes.
 */
export function createApp(options: CreateAppOptions): Hono {
  const app = new Hono();
  const dbLabel = options.dbPath ?? ":memory:";
  const defaultActor = options.defaultActor ?? DEFAULT_LOCAL_ACTOR;

  app.get("/api/v1/health", (c) =>
    c.json({
      ok: true,
      db: dbLabel,
    }),
  );

  app.all("/mcp", (c) =>
    handleMcpHttpRequest(
      c.req.raw,
      options.version === undefined
        ? { desk: options.desk, defaultActor }
        : { desk: options.desk, defaultActor, version: options.version },
    ),
  );

  return app;
}
