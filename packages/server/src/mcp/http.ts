import { type Desk, mapError } from "@loredesk/core";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { type AuthMode, DEFAULT_LOCAL_ACTOR, resolveHttpActor } from "../actor.js";
import { createMcpServer } from "./server.js";

export interface McpHttpOptions {
  desk: Desk;
  defaultActor?: string;
  authMode?: AuthMode;
  version?: string;
}

/**
 * Stateless Streamable HTTP handler for `/mcp`, built on Web Standards so the
 * same Hono app runs on Node and Cloudflare Workers.
 */
export async function handleMcpHttpRequest(
  request: Request,
  options: McpHttpOptions,
): Promise<Response> {
  let actor: string;
  try {
    actor = await resolveHttpActor(request, options.desk, {
      authMode: options.authMode ?? "local",
      defaultActor: options.defaultActor ?? DEFAULT_LOCAL_ACTOR,
    });
  } catch (error) {
    const mapped = mapError(error);
    return Response.json(mapped.body, { status: mapped.status });
  }

  const transport = new WebStandardStreamableHTTPServerTransport({
    enableJsonResponse: true,
  });
  const server = createMcpServer(
    options.version === undefined
      ? { desk: options.desk, actor }
      : { desk: options.desk, actor, version: options.version },
  );

  try {
    await server.connect(transport);
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
}
