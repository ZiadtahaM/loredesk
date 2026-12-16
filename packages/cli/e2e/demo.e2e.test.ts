import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const CLI_BIN = join(REPO_ROOT, "packages/cli/dist/bin.js");
const DEMO_DIR = join(REPO_ROOT, "examples/demo");
const REPLAY_SCRIPT = join(DEMO_DIR, "run-loop.ts");
const BUSINESS_SESSION = join(DEMO_DIR, "claude-code-session-business.md");
const DEV_SESSION = join(DEMO_DIR, "claude-code-session-dev.md");

function ensureCliBuilt(): void {
  if (!existsSync(CLI_BIN)) {
    execFileSync("pnpm", ["--filter", "loredesk", "build"], { cwd: REPO_ROOT, stdio: "inherit" });
  }
}

describe("examples/demo/", () => {
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  it("replays both business and dev agent-human handoff loops via run-loop.ts", async () => {
    ensureCliBuilt();

    const child = spawn(process.execPath, ["--experimental-strip-types", REPLAY_SCRIPT], {
      env: {
        ...process.env,
        LOREDESK_CLI: CLI_BIN,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    cleanups.push(async () => {
      if (child.exitCode === null) child.kill();
    });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });

    const exitCode = await new Promise<number | null>((resolveExit) => {
      if (child.exitCode !== null) resolveExit(child.exitCode);
      else child.once("exit", resolveExit);
    });

    expect(exitCode, `stdout:\n${stdout}\nstderr:\n${stderr}`).toBe(0);
    expect(stdout).toContain("[agent:sales] Waiting for human:owner on tasks/t-b00003");
    expect(stdout).toContain("Approved - proceed with 12% for 6 months");
    expect(stdout).toContain("[agent:sales] Done: tasks/t-b00002");
    expect(stdout).toContain(
      "Keep key globally unique with a PRIMARY KEY on key and a 24h TTL index on created_at.",
    );
    expect(stdout).toContain("[agent:coder] Done: tasks/t-d00003");
    expect(stdout).toContain("Demo loop OK");
  });

  it("ships Claude Code session scripts referencing the real MCP tools", async () => {
    expect(existsSync(join(DEMO_DIR, "README.md"))).toBe(true);
    expect(existsSync(BUSINESS_SESSION)).toBe(true);
    expect(existsSync(DEV_SESSION)).toBe(true);

    const businessDoc = await readFile(BUSINESS_SESSION, "utf8");
    for (const token of [
      "loredesk init --template business",
      "--agent-writes draft",
      "agent:sales",
      "human:owner",
      "tasks/t-b00002",
      "tasks/t-b00003",
      "orient",
      "task_list",
      "inbox",
      "task_claim",
      "task_update",
    ]) {
      expect(businessDoc).toContain(token);
    }

    const devDoc = await readFile(DEV_SESSION, "utf8");
    for (const token of [
      "loredesk init --template dev",
      "agent:coder",
      "human:lead",
      "tasks/t-d00003",
      "orient",
      "read",
      "task_create",
      "task_list",
      "inbox",
      "task_claim",
      "task_update",
    ]) {
      expect(devDoc).toContain(token);
    }
  });
});
