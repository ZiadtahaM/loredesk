import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { openDesk } from "@loredesk/core";
import { afterEach, describe, expect, it } from "vitest";
import { formatStartupBanner, parseCliArgs, runCli } from "./index.js";

function captureCli(
  argv: string[],
  options: { env?: Record<string, string | undefined>; signal?: AbortSignal } = {},
) {
  let stdout = "";
  let stderr = "";
  const promise = runCli(argv, {
    stdout: (chunk) => {
      stdout += chunk;
    },
    stderr: (chunk) => {
      stderr += chunk;
    },
    ...(options.env !== undefined ? { env: options.env } : {}),
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
  });
  return promise.then((code) => ({ code, stdout, stderr }));
}

describe("loredesk CLI", () => {
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  it("parses flags with LOREDESK_* env var fallbacks and flag precedence", () => {
    const fromEnv = parseCliArgs(["serve"], {
      LOREDESK_DB: "/tmp/env.db",
      LOREDESK_PORT: "5555",
      LOREDESK_HOST: "0.0.0.0",
      LOREDESK_AS: "agent:env",
      LOREDESK_AGENT_WRITES: "draft",
      LOREDESK_URL: "http://127.0.0.1:5555",
      LOREDESK_TOKEN: "ld_abc",
    });
    expect(fromEnv.config).toEqual({
      dbPath: "/tmp/env.db",
      port: 5555,
      host: "0.0.0.0",
      actor: "agent:env",
      agentWrites: "draft",
      url: "http://127.0.0.1:5555",
      token: "ld_abc",
    });

    const overridden = parseCliArgs(
      [
        "mcp",
        "--db",
        "./flag.db",
        "--port",
        "4848",
        "--as",
        "agent:flag",
        "--agent-writes",
        "published",
      ],
      {
        LOREDESK_DB: "/tmp/env.db",
        LOREDESK_PORT: "5555",
        LOREDESK_AS: "agent:env",
        LOREDESK_AGENT_WRITES: "draft",
      },
    );
    expect(overridden.command).toBe("mcp");
    expect(overridden.config.dbPath).toBe("./flag.db");
    expect(overridden.config.port).toBe(4848);
    expect(overridden.config.actor).toBe("agent:flag");
    expect(overridden.config.agentWrites).toBe("published");
  });

  it("formats a friendly first-run banner with the claude mcp add command", () => {
    const banner = formatStartupBanner({
      url: "http://127.0.0.1:4747",
      dbPath: "/tmp/lore.db",
      firstRun: true,
      agentWrites: "published",
    });
    expect(banner).toContain("/tmp/lore.db (created)");
    expect(banner).toContain("claude mcp add loredesk -- npx -y loredesk mcp --as agent:assistant");
  });

  it("runs import, actor add, tasks --mine, history, diff, tag, revert, and export", async () => {
    const dir = await mkdtemp(join(tmpdir(), "loredesk-cli-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const dbPath = join(dir, "lore.db");
    const fixtureDir = resolve(process.cwd(), "fixtures/okf/minimal");

    // import using LOREDESK_DB env var
    const imp = await captureCli(["import", fixtureDir, "--as", "human:patryk"], {
      env: { LOREDESK_DB: dbPath },
    });
    expect(imp.code).toBe(0);
    expect(imp.stdout).toContain("Imported");

    // actor add --print-token + actor list
    const actorAdd = await captureCli([
      "actor",
      "add",
      "agent:sales",
      "--print-token",
      "--db",
      dbPath,
    ]);
    expect(actorAdd.code).toBe(0);
    expect(actorAdd.stdout).toContain("Added actor agent:sales");
    expect(actorAdd.stdout).toMatch(/Token: ld_/);

    const actorList = await captureCli(["actor", "list", "--db", dbPath]);
    expect(actorList.code).toBe(0);
    expect(actorList.stdout).toContain("agent:sales");

    // Write two versions of a concept + create a task for human:patryk
    const desk = await openDesk({ path: dbPath });
    try {
      await desk.changes.write("agent:sales", {
        id: "company/discounts",
        type: "Policy",
        title: "Discounts",
        body: "Max 10% discount.",
        log: "v1 discounts",
      });
      await desk.changes.write("agent:sales", {
        id: "company/discounts",
        type: "Policy",
        title: "Discount Policy",
        body: "Max 10% discount.\nAbove 10% needs approval.",
        expected_version: 1,
        log: "v2 approval rule",
      });
      await desk.tasks.taskCreate("agent:sales", {
        title: "Approve ACME discount",
        body: "Please approve 12%.",
        assignee: "human:patryk",
        priority: 1,
      });
    } finally {
      await desk.close();
    }

    // tasks --mine
    const tasksRes = await captureCli(["tasks", "--mine", "--db", dbPath, "--as", "human:patryk"]);
    expect(tasksRes.code).toBe(0);
    expect(tasksRes.stdout).toContain("Approve ACME discount");

    // history
    const histRes = await captureCli(["history", "company/discounts", "--db", dbPath]);
    expect(histRes.code).toBe(0);
    expect(histRes.stdout).toContain("v2");
    expect(histRes.stdout).toContain("v1");

    // diff
    const diffRes = await captureCli(["diff", "company/discounts", "1", "2", "--db", dbPath]);
    expect(diffRes.code).toBe(0);
    expect(diffRes.stdout).toContain("title:");
    expect(diffRes.stdout).toContain("Above 10% needs approval.");

    // tag
    const tagRes = await captureCli([
      "tag",
      "before-revert",
      "--db",
      dbPath,
      "--as",
      "human:patryk",
    ]);
    expect(tagRes.code).toBe(0);
    expect(tagRes.stdout).toContain("as before-revert");

    // revert
    const revertRes = await captureCli([
      "revert",
      "company/discounts@1",
      "--db",
      dbPath,
      "--as",
      "human:patryk",
    ]);
    expect(revertRes.code).toBe(0);
    expect(revertRes.stdout).toContain("Reverted company/discounts@1");

    // export (as of tag before-revert)
    const exportDir = join(dir, "exported");
    const exportRes = await captureCli([
      "export",
      exportDir,
      "--as-of",
      "before-revert",
      "--db",
      dbPath,
    ]);
    expect(exportRes.code).toBe(0);
    expect(exportRes.stdout).toContain("Exported");
    expect(await readFile(join(exportDir, "index.md"), "utf8")).toContain('okf_version: "0.1"');
    expect(await readFile(join(exportDir, "company/discounts.md"), "utf8")).toContain(
      "Above 10% needs approval.",
    );
  });

  it("serves HTTP on ephemeral port, prints startup banner, and shuts down cleanly", async () => {
    const dir = await mkdtemp(join(tmpdir(), "loredesk-serve-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const dbPath = join(dir, "lore.db");
    const ac = new AbortController();

    let stdout = "";
    let stderr = "";
    const runPromise = runCli(["--db", dbPath, "--port", "0"], {
      stdout: (chunk) => {
        stdout += chunk;
        if (stdout.includes("Press Ctrl+C to stop.")) {
          ac.abort();
        }
      },
      stderr: (chunk) => {
        stderr += chunk;
      },
      signal: ac.signal,
    });

    const code = await runPromise;
    expect(stderr).toBe("");
    expect(code).toBe(0);
    expect(stdout).toContain("(created)");
    expect(stdout).toContain("claude mcp add loredesk -- npx -y loredesk mcp --as agent:assistant");
  });

  it("fails cleanly when mcp is missing --as", async () => {
    const res = await captureCli(["mcp"], { env: {} });
    expect(res.code).toBe(1);
    expect(res.stderr).toContain("--as");
  });
});
