import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { startNodeServer } from "@loredesk/server";
import { afterEach, describe, expect, it } from "vitest";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const CLI_BIN = join(REPO_ROOT, "packages/cli/dist/bin.js");
const RUNTIME_SCRIPT = join(REPO_ROOT, "examples/polling-runtime/runtime.ts");

function ensureCliBuilt(): void {
  if (!existsSync(CLI_BIN)) {
    execFileSync("pnpm", ["--filter", "loredesk", "build"], { cwd: REPO_ROOT, stdio: "inherit" });
  }
}

describe("examples/", () => {
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  it("ships valid Claude Code and Codex configs for local stdio and network token modes", async () => {
    const claudeLocal = JSON.parse(
      await readFile(join(REPO_ROOT, "examples/claude-code/.mcp.json"), "utf8"),
    ) as { mcpServers: { loredesk: { type: string; command: string; args: string[] } } };
    expect(claudeLocal.mcpServers.loredesk).toEqual({
      type: "stdio",
      command: "npx",
      args: ["-y", "loredesk", "mcp", "--as", "agent:assistant"],
    });

    const claudeRemote = JSON.parse(
      await readFile(join(REPO_ROOT, "examples/claude-code/.mcp.remote.json"), "utf8"),
    ) as {
      mcpServers: { loredesk: { type: string; url: string; headers: Record<string, string> } };
    };
    expect(claudeRemote.mcpServers.loredesk).toEqual({
      type: "http",
      url: "https://desk.example.com/mcp",
      headers: { Authorization: `Bearer \${LOREDESK_TOKEN}` },
    });

    const codexLocal = await readFile(join(REPO_ROOT, "examples/codex/config.toml"), "utf8");
    expect(codexLocal).toContain("[mcp_servers.loredesk]");
    expect(codexLocal).toContain('command = "npx"');
    expect(codexLocal).toContain('args = ["-y", "loredesk", "mcp", "--as", "agent:assistant"]');

    const codexRemote = await readFile(
      join(REPO_ROOT, "examples/codex/config.remote.toml"),
      "utf8",
    );
    expect(codexRemote).toContain("[mcp_servers.loredesk]");
    expect(codexRemote).toContain('url = "https://desk.example.com/mcp"');
    expect(codexRemote).toContain('bearer_token_env_var = "LOREDESK_TOKEN"');
  });

  it("runs polling-runtime end-to-end: asks human, waits for unblock, and finishes", async () => {
    ensureCliBuilt();
    const dir = await mkdtemp(join(tmpdir(), "loredesk-examples-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const dbPath = join(dir, "lore.db");

    const server = await startNodeServer({ dbPath, host: "127.0.0.1", port: 0 });
    cleanups.push(() => server.close());

    const child = spawn(process.execPath, ["--experimental-strip-types", RUNTIME_SCRIPT], {
      env: {
        ...process.env,
        LOREDESK_CLI: CLI_BIN,
        LOREDESK_DB: dbPath,
        LOREDESK_POLL_MS: "50",
        LOREDESK_TIMEOUT_MS: "10000",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    cleanups.push(async () => {
      if (child.exitCode === null) child.kill();
    });

    let stdout = "";
    let stderr = "";
    let questionId: string | undefined;
    let ownTaskId: string | undefined;
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
      const match = /via (tasks\/t-[a-z0-9]+) \(blocks (tasks\/t-[a-z0-9]+)\)/.exec(stdout);
      if (match?.[1] && match[2]) {
        questionId = match[1];
        ownTaskId = match[2];
      }
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });

    for (let i = 0; i < 100 && questionId === undefined; i++) {
      if (child.exitCode !== null) break;
      await sleep(50);
    }
    expect(questionId, `stdout:\n${stdout}\nstderr:\n${stderr}`).toBeDefined();
    expect(ownTaskId).toBeDefined();

    await server.desk.tasks.taskClaim("human:patryk", { id: questionId as string });
    await server.desk.tasks.taskUpdate("human:patryk", {
      id: questionId as string,
      state: "done",
      result: "Approved 15% discount.",
    });

    const exitCode = await new Promise<number | null>((resolveExit) => {
      if (child.exitCode !== null) resolveExit(child.exitCode);
      else child.once("exit", resolveExit);
    });
    expect(exitCode, `stdout:\n${stdout}\nstderr:\n${stderr}`).toBe(0);
    expect(stdout).toContain("Approved 15% discount.");
    expect(stdout).toContain(`Done: ${ownTaskId as string}`);

    const tasks = await server.desk.tasks.listTasks({ assignee: "agent:poller" });
    const finished = tasks.find((t) => t.id === ownTaskId);
    expect(finished?.state).toBe("done");
    expect(finished?.result).toBe("Finished after human answer: Approved 15% discount.");
  });

  it("exits with code 2 when polling-runtime times out waiting for unblock", async () => {
    ensureCliBuilt();
    const dir = await mkdtemp(join(tmpdir(), "loredesk-examples-timeout-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const dbPath = join(dir, "lore.db");

    const child = spawn(process.execPath, ["--experimental-strip-types", RUNTIME_SCRIPT], {
      env: {
        ...process.env,
        LOREDESK_CLI: CLI_BIN,
        LOREDESK_DB: dbPath,
        LOREDESK_POLL_MS: "40",
        LOREDESK_TIMEOUT_MS: "150",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    cleanups.push(async () => {
      if (child.exitCode === null) child.kill();
    });

    const exitCode = await new Promise<number | null>((resolveExit) => {
      child.once("exit", resolveExit);
    });
    expect(exitCode).toBe(2);
  });
});
