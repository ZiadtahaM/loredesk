import { existsSync } from "node:fs";
import { resolve } from "node:path";
import {
  exportBundle,
  type ImportExistingStrategy,
  importBundle,
  isLoredeskError,
  openDesk,
} from "@loredesk/core";
import { DEFAULT_LOCAL_ACTOR, startNodeServer, startStdioMcp } from "@loredesk/server";
import { type CliConfig, parseCliArgs } from "./args.js";

export const CLI_VERSION = "0.1.0";

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  env?: Record<string, string | undefined>;
  /** Optional signal hook for tests to stop long-running commands (`serve`, `mcp`). */
  signal?: AbortSignal;
}

const defaultIo: CliIo = {
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  env: process.env,
};

export function formatHelp(): string {
  return [
    "Loredesk — shared brain and task desk for AI agents and humans.",
    "",
    "Usage:",
    "  loredesk                      Serve REST API + MCP HTTP (default port 4747, ./lore.db)",
    "  loredesk mcp --as <actor>     Run MCP over stdio (proxies to running server if present)",
    "  loredesk import <dir>         Import an OKF bundle or Markdown folder",
    "  loredesk export <dir>         Export a clean OKF bundle with index.md and log.md",
    "  loredesk actor add <id>       Register an actor (use --print-token to generate a token)",
    "  loredesk tasks [--mine]       Show open and claimed tasks",
    "  loredesk history <id>         Show revision history of a concept",
    "  loredesk diff <id> <v1> <v2>  Show frontmatter and body diff between two versions",
    "  loredesk revert <c-id|id@v>   Undo a change or restore a concept version",
    "  loredesk tag <name>           Tag the current state",
    "",
    "Options (or LOREDESK_* env vars):",
    "  --db <path>                   SQLite database path (LOREDESK_DB, default ./lore.db)",
    "  --port <port>                 HTTP port (LOREDESK_PORT, default 4747)",
    "  --host <host>                 HTTP host (LOREDESK_HOST, default 127.0.0.1)",
    "  --as <actor>                  Actor id, e.g. agent:assistant or human:patryk (LOREDESK_AS)",
    "  --agent-writes <mode>         draft | published (LOREDESK_AGENT_WRITES, default published)",
    "  --url <url>                   Server URL for `mcp` proxy (LOREDESK_URL)",
    "  --token <token>               Bearer token for `mcp` proxy (LOREDESK_TOKEN)",
    "  --json                        Output machine-readable JSON",
    "  -h, --help                    Show this help message",
    "  -v, --version                 Print version",
    "",
  ].join("\n");
}

export function formatStartupBanner(options: {
  url: string;
  dbPath: string;
  firstRun: boolean;
  agentWrites: string;
}): string {
  const dbStatus = options.firstRun ? "created" : "opened";
  const lines = [
    `Loredesk v${CLI_VERSION} listening on ${options.url}`,
    `  Web UI:   ${options.url}`,
    `  Database: ${options.dbPath} (${dbStatus})`,
    `  REST API: ${options.url}/api/v1`,
    `  MCP HTTP: ${options.url}/mcp`,
  ];
  if (options.agentWrites === "draft") {
    lines.push("  Policy:   agents write drafts only (--agent-writes draft)");
  }
  lines.push(
    "",
    "Connect Claude Code:",
    "  claude mcp add loredesk -- npx -y loredesk mcp --as agent:assistant",
    "",
    "Press Ctrl+C to stop.",
    "",
  );
  return lines.join("\n");
}

function waitForShutdown(signal?: AbortSignal, watchStdin = false): Promise<void> {
  return new Promise<void>((resolveWait) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      process.off("SIGINT", finish);
      process.off("SIGTERM", finish);
      signal?.removeEventListener("abort", finish);
      if (watchStdin) {
        process.stdin.off("end", finish);
        process.stdin.off("close", finish);
      }
      resolveWait();
    };
    if (signal?.aborted) {
      finish();
      return;
    }
    process.on("SIGINT", finish);
    process.on("SIGTERM", finish);
    signal?.addEventListener("abort", finish);
    if (watchStdin) {
      process.stdin.on("end", finish);
      process.stdin.on("close", finish);
    }
  });
}

function parseOnExisting(raw: string | undefined): ImportExistingStrategy {
  if (raw === undefined) return "skip";
  if (raw === "skip" || raw === "update" || raw === "error") return raw;
  throw new Error(`Invalid --on-existing value: '${raw}' (expected skip, update, or error)`);
}

function parseVersionArg(raw: string | undefined, label: string): number {
  if (raw === undefined || !/^\d+$/.test(raw)) {
    throw new Error(`Expected positive integer for ${label}, got '${raw ?? ""}'`);
  }
  const num = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(num) || num < 1) {
    throw new Error(`Expected positive integer for ${label}, got '${raw}'`);
  }
  return num;
}

async function runServe(config: CliConfig, io: CliIo): Promise<number> {
  const dbPath = config.dbPath === ":memory:" ? ":memory:" : resolve(config.dbPath);
  const firstRun = dbPath !== ":memory:" && !existsSync(dbPath);
  const running = await startNodeServer({
    dbPath,
    host: config.host,
    port: config.port,
    agentWrites: config.agentWrites,
    ...(config.actor !== undefined ? { defaultActor: config.actor } : {}),
  });

  io.stdout(
    formatStartupBanner({
      url: running.url,
      dbPath: running.dbPath,
      firstRun,
      agentWrites: config.agentWrites,
    }),
  );

  try {
    await waitForShutdown(io.signal);
  } finally {
    await running.close();
  }
  return 0;
}

async function runMcp(config: CliConfig, io: CliIo): Promise<number> {
  if (!config.actor) {
    throw new Error("Missing actor: pass --as agent:<name> (or set LOREDESK_AS)");
  }
  const handle = await startStdioMcp({
    actor: config.actor,
    dbPath: config.dbPath,
    port: config.port,
    agentWrites: config.agentWrites,
    ...(config.url !== undefined ? { url: config.url } : {}),
    ...(config.token !== undefined ? { token: config.token } : {}),
  });

  try {
    await waitForShutdown(io.signal, true);
  } finally {
    await handle.close();
  }
  return 0;
}

async function runWithDesk(
  config: CliConfig,
  fn: (desk: Awaited<ReturnType<typeof openDesk>>) => Promise<void>,
): Promise<void> {
  const desk = await openDesk({
    path: config.dbPath,
    agentWrites: config.agentWrites,
  });
  try {
    await fn(desk);
  } finally {
    await desk.close();
  }
}

/**
 * Main CLI dispatcher. Thin adapter over core services and `@loredesk/server`.
 * Returns process exit code (0 on success, 1 on error).
 */
export async function runCli(argv: readonly string[], io: CliIo = defaultIo): Promise<number> {
  try {
    const parsed = parseCliArgs(argv, io.env ?? process.env);

    if (parsed.flags.version) {
      io.stdout(`${CLI_VERSION}\n`);
      return 0;
    }
    if (parsed.flags.help || parsed.command === "help") {
      io.stdout(formatHelp());
      return 0;
    }

    const { command, positionals, config, flags } = parsed;
    const defaultActor = config.actor ?? DEFAULT_LOCAL_ACTOR;

    switch (command) {
      case "serve":
        return await runServe(config, io);

      case "mcp":
        return await runMcp(config, io);

      case "import": {
        const dir = positionals[0];
        if (!dir) throw new Error("Usage: loredesk import <dir>");
        const onExisting = parseOnExisting(flags.onExisting);
        await runWithDesk(config, async (desk) => {
          const result = await importBundle(desk.changes, defaultActor, {
            dir,
            onExisting,
            ...(flags.defaultType !== undefined ? { defaultType: flags.defaultType } : {}),
            ...(flags.log !== undefined ? { log: flags.log } : {}),
          });
          if (flags.json) {
            io.stdout(`${JSON.stringify(result, null, 2)}\n`);
            return;
          }
          const changeText = result.change ? ` (${result.change})` : "";
          io.stdout(
            `Imported ${result.concepts.length} concept(s) (${result.created} created, ${result.updated} updated, ${result.skipped.length} skipped)${changeText}.\n`,
          );
          for (const w of result.warnings) {
            io.stderr(`warning [${w.code}] ${w.path}: ${w.message}\n`);
          }
        });
        return 0;
      }

      case "export": {
        const dir = positionals[0];
        if (!dir) throw new Error("Usage: loredesk export <dir>");
        await runWithDesk(config, async (desk) => {
          const result = await exportBundle(desk.storage, {
            dir,
            includeDrafts: flags.includeDrafts,
            ...(flags.asOf !== undefined ? { asOf: flags.asOf } : {}),
          });
          if (flags.json) {
            io.stdout(`${JSON.stringify(result, null, 2)}\n`);
            return;
          }
          const asOfText = result.asOfChange ? ` (as of ${result.asOfChange})` : "";
          io.stdout(
            `Exported ${result.concepts} concept(s) (${result.files.length} files, ${result.events} events) to ${result.dir}${asOfText}.\n`,
          );
        });
        return 0;
      }

      case "actor": {
        const sub = positionals[0];
        if (sub === "add") {
          const actorId = positionals[1];
          if (!actorId) throw new Error("Usage: loredesk actor add <id> [--print-token]");
          await runWithDesk(config, async (desk) => {
            const added = await desk.actors.addActor(actorId, {
              withToken: flags.printToken,
              ...(flags.name !== undefined ? { name: flags.name } : {}),
            });
            if (flags.json) {
              io.stdout(`${JSON.stringify(added, null, 2)}\n`);
              return;
            }
            io.stdout(`Added actor ${added.id} (${added.name})\n`);
            if (added.token !== undefined) {
              io.stdout(`Token: ${added.token}\n`);
            }
          });
          return 0;
        }
        if (sub === "list") {
          await runWithDesk(config, async (desk) => {
            const actors = await desk.actors.listActors();
            if (flags.json) {
              io.stdout(`${JSON.stringify({ actors }, null, 2)}\n`);
              return;
            }
            if (actors.length === 0) {
              io.stdout("No actors registered.\n");
              return;
            }
            for (const actor of actors) {
              const tokenBadge = actor.has_token ? " [token]" : "";
              io.stdout(`${actor.id}\t${actor.name}${tokenBadge}\n`);
            }
          });
          return 0;
        }
        throw new Error("Usage: loredesk actor add <id> [--print-token] | loredesk actor list");
      }

      case "tasks": {
        await runWithDesk(config, async (desk) => {
          const orient = await desk.inbox.orient(defaultActor);
          const tasks = orient.my_open_tasks;
          if (flags.json) {
            io.stdout(`${JSON.stringify({ actor: orient.actor, tasks }, null, 2)}\n`);
            return;
          }
          if (tasks.length === 0) {
            io.stdout(`No open tasks for ${orient.actor}.\n`);
            return;
          }
          for (const task of tasks) {
            const title = task.title ?? "(untitled)";
            const ready = task.ready ? "" : " [waiting]";
            const due = task.due ? ` due:${task.due}` : "";
            io.stdout(
              `${task.id}  [p${task.priority} ${task.state}]  ${task.kind}  ${title}${due}${ready}\n`,
            );
          }
        });
        return 0;
      }

      case "history": {
        const id = positionals[0];
        if (!id) throw new Error("Usage: loredesk history <id>");
        await runWithDesk(config, async (desk) => {
          const revisions = await desk.changes.history(id);
          if (flags.json) {
            io.stdout(`${JSON.stringify({ id, revisions }, null, 2)}\n`);
            return;
          }
          for (const rev of revisions) {
            const who = rev.actor ?? "system";
            const status = rev.deleted ? "deleted" : (rev.status ?? "");
            const msg = rev.message ? `  "${rev.message}"` : "";
            io.stdout(
              `v${rev.version}  ${rev.change}  ${rev.at}  ${who}  ${rev.kind}  ${status}${msg}\n`,
            );
          }
        });
        return 0;
      }

      case "diff": {
        const [id, rawV1, rawV2] = positionals;
        if (!id || !rawV1 || !rawV2) {
          throw new Error("Usage: loredesk diff <id> <v1> <v2>");
        }
        const from = parseVersionArg(rawV1, "v1");
        const to = parseVersionArg(rawV2, "v2");
        await runWithDesk(config, async (desk) => {
          const result = await desk.changes.diff(id, from, to);
          if (flags.json) {
            io.stdout(`${JSON.stringify(result, null, 2)}\n`);
            return;
          }
          if (result.frontmatter.length === 0 && result.patch === "") {
            io.stdout("No differences.\n");
            return;
          }
          for (const change of result.frontmatter) {
            io.stdout(
              `${change.field}: ${JSON.stringify(change.from)} -> ${JSON.stringify(change.to)}\n`,
            );
          }
          if (result.patch !== "") {
            io.stdout(`${result.patch}${result.patch.endsWith("\n") ? "" : "\n"}`);
          }
        });
        return 0;
      }

      case "revert": {
        const target = positionals[0];
        if (!target) throw new Error("Usage: loredesk revert <c-id|id@v>");
        await runWithDesk(config, async (desk) => {
          const result = await desk.changes.revert(
            defaultActor,
            target,
            flags.log !== undefined ? { log: flags.log } : {},
          );
          if (flags.json) {
            io.stdout(`${JSON.stringify(result, null, 2)}\n`);
            return;
          }
          if (!result.change) {
            io.stdout(`Nothing to revert for ${target}.\n`);
            return;
          }
          io.stdout(
            `Reverted ${target} as ${result.change} (${result.reverted.length} concept(s)).\n`,
          );
          if (result.overwritten.length > 0) {
            io.stderr(`note: overwrote later changes on: ${result.overwritten.join(", ")}\n`);
          }
        });
        return 0;
      }

      case "tag": {
        const name = positionals[0];
        if (!name) throw new Error("Usage: loredesk tag <name>");
        await runWithDesk(config, async (desk) => {
          const result = await desk.changes.tag(defaultActor, name);
          if (flags.json) {
            io.stdout(`${JSON.stringify(result, null, 2)}\n`);
            return;
          }
          io.stdout(`Tagged ${result.change} as ${result.name}\n`);
        });
        return 0;
      }

      default:
        throw new Error(`Unknown command '${command}'. Run 'loredesk --help' for usage.`);
    }
  } catch (error) {
    if (isLoredeskError(error)) {
      io.stderr(`error [${error.code}]: ${error.message}\n`);
    } else if (error instanceof Error) {
      io.stderr(`error: ${error.message}\n`);
    } else {
      io.stderr(`error: ${String(error)}\n`);
    }
    return 1;
  }
}
