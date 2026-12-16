import type { Desk } from "@loredesk/core";
import { Hono } from "hono";
import { type AuthMode, DEFAULT_LOCAL_ACTOR } from "./actor.js";
import { handleMcpHttpRequest } from "./mcp/http.js";
import { registerRestRoutes } from "./rest/routes.js";
import { registerSecurityMiddleware } from "./security.js";
import { registerStaticUi } from "./static-ui.js";

export interface CreateAppOptions {
  desk: Desk;
  /** Database path reported by `/api/v1/health` for single-writer discovery. */
  dbPath?: string;
  defaultActor?: string;
  /** Authentication mode for REST and `/mcp` (defaults to `"local"`). */
  authMode?: AuthMode;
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
  const authMode: AuthMode = options.authMode ?? "local";

  registerSecurityMiddleware(app, authMode);

  app.get("/api/v1/health", (c) =>
    c.json({
      ok: true,
      db: dbLabel,
      auth: authMode,
    }),
  );

  registerRestRoutes(app, { desk: options.desk, defaultActor, authMode });

  app.all("/mcp", (c) =>
    handleMcpHttpRequest(
      c.req.raw,
      options.version === undefined
        ? { desk: options.desk, defaultActor, authMode }
        : { desk: options.desk, defaultActor, authMode, version: options.version },
    ),
  );

  registerStaticUi(app, options.uiDir);

  return app;
}
