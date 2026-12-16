import { type AgentWriteMode, type Clock, formatErrorEnvelope, parseActorId } from "@loredesk/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { ACTOR_HEADER } from "../actor.js";
import { findRunningServer } from "../discovery.js";
import { startNodeServer } from "../node-server.js";
import { createMcpServer, MCP_SERVER_NAME, MCP_SERVER_VERSION } from "./server.js";

export interface McpProxyOptions {
  serverUrl: string;
  actor: string;
  token?: string;
  version?: string;
}

export interface McpProxyHandle {
  readonly server: Server;
  close(): Promise<void>;
}

/**
 * Creates a local MCP Server that forwards all tool calls to a running Loredesk
 * HTTP server over Streamable HTTP (`/mcp`), so stdio agents never open SQLite directly.
 */
export async function createMcpProxyServer(options: McpProxyOptions): Promise<McpProxyHandle> {
  const actor = parseActorId(options.actor).id;
  const mcpUrl = new URL(
    "/mcp",
    options.serverUrl.endsWith("/") ? options.serverUrl : `${options.serverUrl}/`,
  );

  const headers: Record<string, string> = { [ACTOR_HEADER]: actor };
  if (options.token !== undefined && options.token.trim() !== "") {
    headers.authorization = `Bearer ${options.token.trim()}`;
  }

  const clientTransport = new StreamableHTTPClientTransport(mcpUrl, {
    requestInit: { headers },
  });
  const client = new Client({
    name: `${MCP_SERVER_NAME}-stdio-proxy`,
    version: options.version ?? MCP_SERVER_VERSION,
  });
  await client.connect(clientTransport);

  const server = new Server(
    { name: MCP_SERVER_NAME, version: options.version ?? MCP_SERVER_VERSION },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const result = await client.listTools();
    return { tools: result.tools };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    try {
      const result = await client.callTool({
        name: request.params.name,
        arguments: request.params.arguments ?? {},
      });
      return result;
    } catch (error) {
      return {
        isError: true,
        content: [{ type: "text", text: JSON.stringify(formatErrorEnvelope(error)) }],
      };
    }
  });

  return {
    server,
    async close() {
      await server.close();
      await client.close();
    },
  };
}

export interface StartStdioMcpOptions {
  actor: string;
  dbPath?: string;
  /** Explicit server URL; when set, always proxies and never opens SQLite. */
  url?: string;
  /** Default HTTP port to probe for an already-running server (default 4747). */
  port?: number;
  token?: string;
  agentWrites?: AgentWriteMode;
  clock?: Clock;
  /** Override transport (for in-memory tests). Defaults to StdioServerTransport. */
  transport?: Transport;
}

export interface StdioMcpHandle {
  readonly mode: "proxy" | "embedded";
  readonly serverUrl: string;
  close(): Promise<void>;
}

/**
 * Starts Loredesk MCP over stdio using single-writer discovery:
 * - If a server is already running for this database (or `--url` is given),
 *   proxies to it over HTTP without opening SQLite.
 * - Otherwise starts an embedded HTTP server on 127.0.0.1:0 so subsequent
 *   `loredesk mcp` processes proxy to it instead of contending on the SQLite lock.
 */
export async function startStdioMcp(options: StartStdioMcpOptions): Promise<StdioMcpHandle> {
  const actor = parseActorId(options.actor).id;
  const dbPath = options.dbPath ?? "./lore.db";
  const transport = options.transport ?? new StdioServerTransport();

  const runningUrl = await findRunningServer({
    ...(options.url !== undefined ? { url: options.url } : { dbPath }),
    ...(options.port !== undefined ? { port: options.port } : {}),
  });

  if (options.url !== undefined && runningUrl === undefined) {
    throw new Error(`No Loredesk server reachable at ${options.url}`);
  }

  if (runningUrl !== undefined) {
    const proxy = await createMcpProxyServer({
      serverUrl: runningUrl,
      actor,
      ...(options.token !== undefined ? { token: options.token } : {}),
    });
    await proxy.server.connect(transport);
    return {
      mode: "proxy",
      serverUrl: runningUrl,
      close: () => proxy.close(),
    };
  }

  const embedded = await startNodeServer({
    dbPath,
    host: "127.0.0.1",
    port: 0,
    ...(options.agentWrites !== undefined ? { agentWrites: options.agentWrites } : {}),
    ...(options.clock !== undefined ? { clock: options.clock } : {}),
  });

  const server = createMcpServer({ desk: embedded.desk, actor });
  try {
    await server.connect(transport);
  } catch (error) {
    await embedded.close();
    throw error;
  }

  let closed = false;
  return {
    mode: "embedded",
    serverUrl: embedded.url,
    async close() {
      if (closed) return;
      closed = true;
      await server.close();
      await embedded.close();
    },
  };
}
