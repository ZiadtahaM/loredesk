import { resolve } from "node:path";

export interface ConnectSnippets {
  claudeCode: string;
  codex: string;
  cursor: string;
  custom: string;
}

export interface ConnectOutput {
  actor: string;
  mode: "local" | "remote";
  url: string | null;
  mcpUrl: string | null;
  token: string | null;
  tokenIssued: boolean;
  snippets: ConnectSnippets;
}

export function normalizeBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (trimmed === "") {
    throw new Error("Invalid --url: URL must not be empty");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid --url '${rawUrl}': expected an http:// or https:// base URL`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Invalid --url '${rawUrl}': protocol must be http: or https:`);
  }
  return trimmed.replace(/\/+$/, "");
}

function quoteShellArg(arg: string): string {
  if (/^[a-zA-Z0-9_./:@=-]+$/.test(arg)) return arg;
  return JSON.stringify(arg);
}

/**
 * Resolves whether an explicit `--db` / `LOREDESK_DB` points to a non-default database file.
 * Returns the absolute path when non-default, or `undefined` when using the default `./lore.db`.
 */
export function resolveCustomDbPath(explicitDb: string | undefined): string | undefined {
  if (explicitDb === undefined || explicitDb.trim() === "" || explicitDb === ":memory:") {
    return undefined;
  }
  const resolved = resolve(explicitDb);
  if (resolved === resolve("./lore.db")) {
    return undefined;
  }
  return resolved;
}

export function buildLocalConnectOutput(options: {
  actor: string;
  customDbPath?: string;
}): ConnectOutput {
  const mcpArgs = ["-y", "loredesk", "mcp", "--as", options.actor];
  if (options.customDbPath !== undefined) {
    mcpArgs.push("--db", options.customDbPath);
  }
  const stdioCmd = ["npx", ...mcpArgs.map(quoteShellArg)].join(" ");

  const cursorConfig = {
    mcpServers: {
      loredesk: {
        command: "npx",
        args: mcpArgs,
      },
    },
  };

  return {
    actor: options.actor,
    mode: "local",
    url: null,
    mcpUrl: null,
    token: null,
    tokenIssued: false,
    snippets: {
      claudeCode: `claude mcp add loredesk -- ${stdioCmd}`,
      codex: `codex mcp add loredesk -- ${stdioCmd}`,
      cursor: JSON.stringify(cursorConfig),
      custom: stdioCmd,
    },
  };
}

export function buildRemoteConnectOutput(options: {
  actor: string;
  url: string;
  token: string | null;
  tokenIssued: boolean;
}): ConnectOutput {
  const baseUrl = normalizeBaseUrl(options.url);
  const mcpUrl = `${baseUrl}/mcp`;
  const tokenDisplay = options.token ?? "<token>";

  const claudeCode = `claude mcp add --transport http loredesk ${mcpUrl} --header "Authorization: Bearer ${tokenDisplay}"`;
  const codex = [
    "[mcp_servers.loredesk]",
    `url = "${mcpUrl}"`,
    'bearer_token_env_var = "LOREDESK_TOKEN"',
  ].join("\n");
  const cursor = JSON.stringify({
    mcpServers: {
      loredesk: {
        url: mcpUrl,
        headers: {
          Authorization: `Bearer \${env:LOREDESK_TOKEN}`,
        },
      },
    },
  });
  const custom = [
    `export LOREDESK_URL=${baseUrl}`,
    `export LOREDESK_TOKEN=${tokenDisplay}`,
    "",
    "# REST API",
    `curl -H "Authorization: Bearer $LOREDESK_TOKEN" ${baseUrl}/api/v1/orient`,
    "",
    "# MCP Streamable HTTP",
    `# Endpoint: ${mcpUrl}`,
    "# Header:   Authorization: Bearer $LOREDESK_TOKEN",
    "",
    "# MCP stdio proxy",
    `npx -y loredesk mcp --url ${baseUrl} --token $LOREDESK_TOKEN`,
  ].join("\n");

  return {
    actor: options.actor,
    mode: "remote",
    url: baseUrl,
    mcpUrl,
    token: options.token,
    tokenIssued: options.tokenIssued,
    snippets: {
      claudeCode,
      codex,
      cursor,
      custom,
    },
  };
}

function indentBlock(text: string, prefix = "  "): string {
  return text
    .split("\n")
    .map((line) => (line === "" ? "" : `${prefix}${line}`))
    .join("\n");
}

export function formatConnectText(
  output: ConnectOutput,
  options: { rotated?: boolean } = {},
): string {
  const lines: string[] = [];

  if (output.mode === "local") {
    lines.push(`Connect ${output.actor} (local stdio):`, "");
    lines.push("Claude Code:", `  ${output.snippets.claudeCode}`, "");
    lines.push("Codex:", `  ${output.snippets.codex}`, "");
    lines.push(
      "Cursor (.cursor/mcp.json or ~/.cursor/mcp.json):",
      `  ${output.snippets.cursor}`,
      "",
    );
    lines.push("Custom runtime:", `  ${output.snippets.custom}`, "");
    lines.push(
      `For a network or shared desk, run: loredesk connect ${output.actor} --url <base-url>`,
      "",
    );
    return lines.join("\n");
  }

  lines.push(`Connect ${output.actor} to ${output.url ?? ""}:`, "");

  if (output.tokenIssued && output.token !== null) {
    if (options.rotated) {
      lines.push("Rotated token (previous token is now invalid).");
    }
    lines.push(`Token: ${output.token}  (shown once — save it now)`);
    lines.push(`  export LOREDESK_TOKEN=${output.token}`, "");
  } else {
    lines.push(`Actor ${output.actor} already has a token. Tokens are only shown at creation.`);
    lines.push("Pass --rotate to issue a new token (this invalidates the old token):", "");
    lines.push(`  loredesk connect ${output.actor} --url ${output.url ?? ""} --rotate`, "");
  }

  lines.push("Claude Code:", `  ${output.snippets.claudeCode}`, "");
  lines.push("Codex (~/.codex/config.toml):", indentBlock(output.snippets.codex), "");
  lines.push("Cursor (.cursor/mcp.json or ~/.cursor/mcp.json):", `  ${output.snippets.cursor}`, "");
  lines.push("Custom runtime:", indentBlock(output.snippets.custom), "");

  return lines.join("\n");
}
