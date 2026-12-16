import type { Desk } from "@loredesk/core";
import { Hono } from "hono";
import { DEFAULT_LOCAL_ACTOR } from "./actor.js";
import { handleMcpHttpRequest } from "./mcp/http.js";
import { registerRestRoutes } from "./rest/routes.js";
import { registerStaticUi } from "./static-ui.js";

export interface CreateAppOptions {
  desk: Desk;
  /** Database path reported by `/api/v1/health` for single-writer discovery. */
  dbPath?: string;
  defaultActor?: string;
  version?: string;
  /** Directory containing the built static web UI (`index.html`). Omit to auto-detect; `false` disables UI serving. */
  uiDir?: string | false;
}

/**
 * Creates the Hono application hosting health, REST (`/api/v1/*`), MCP Streamable HTTP (`/mcp`), and the built Web UI.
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

  registerRestRoutes(app, { desk: options.desk, defaultActor });

  app.all("/mcp", (c) =>
    handleMcpHttpRequest(
      c.req.raw,
      options.version === undefined
        ? { desk: options.desk, defaultActor }
        : { desk: options.desk, defaultActor, version: options.version },
    ),
  );

  registerStaticUi(app, options.uiDir);

  return app;
}
