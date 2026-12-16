import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import { createClient } from "@loredesk/client";
import {
  parseConceptFile,
  TOOL_CONTRACTS,
  TOOL_NAMES,
  type ToolName,
  type ToolOutput,
} from "@loredesk/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterEach, describe, expect, it } from "vitest";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");

interface ToolCallResult {
  isError?: boolean;
  content?: { type: string; text?: string }[];
}

function parseToolOutput<T extends ToolName>(name: T, result: ToolCallResult): ToolOutput<T> {
  expect(result.isError, `Tool ${name} returned error: ${JSON.stringify(result)}`).not.toBe(true);
  const first = result.content?.[0];
  if (first?.type !== "text" || typeof first.text !== "string") {
    throw new Error(`Unexpected tool output: ${JSON.stringify(result)}`);
  }
  return TOOL_CONTRACTS[name].output.parse(JSON.parse(first.text) as unknown) as ToolOutput<T>;
}

function runNpx(
  tarball: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv },
): string {
  return execFileSync("npx", ["--yes", "--package", tarball, "loredesk", ...args], {
    cwd: options.cwd,
    env: options.env,
    encoding: "utf8",
  });
}

async function startPackedServer(
  tarball: string,
  dbPath: string,
  options: { cwd: string; env: NodeJS.ProcessEnv },
): Promise<{ url: string; banner: string; stop: () => Promise<void> }> {
  const child: ChildProcess = spawn(
    "npx",
    ["--yes", "--package", tarball, "loredesk", "--db", dbPath, "--port", "0"],
    {
      cwd: options.cwd,
      env: options.env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    },
  );

  let stdout = "";
  let stderr = "";
  const url = await new Promise<string>((resolveUrl, rejectUrl) => {
    const timer = setTimeout(() => {
      rejectUrl(
        new Error(`Timed out waiting for server startup.\nstdout:\n${stdout}\nstderr:\n${stderr}`),
      );
    }, 20_000);
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
      const match = /listening on (http:\/\/[^\s]+)/.exec(stdout);
      if (match?.[1] && stdout.includes("Press Ctrl+C to stop.")) {
        clearTimeout(timer);
        resolveUrl(match[1]);
      }
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      rejectUrl(
        new Error(
          `Server exited early with code ${String(code)}.\nstdout:\n${stdout}\nstderr:\n${stderr}`,
        ),
      );
    });
  });

  let stopped = false;
  return {
    url,
    banner: stdout,
    stop: async () => {
      if (stopped || child.exitCode !== null) return;
      stopped = true;
      await new Promise<void>((resolveStop) => {
        const timer = setTimeout(() => {
          if (child.pid !== undefined) {
            try {
              process.kill(-child.pid, "SIGKILL");
            } catch {
              // Already exited
            }
          }
          resolveStop();
        }, 5_000);
        child.once("exit", () => {
          clearTimeout(timer);
          resolveStop();
        });
        if (child.pid !== undefined) {
          try {
            process.kill(-child.pid, "SIGTERM");
          } catch {
            clearTimeout(timer);
            resolveStop();
          }
        } else {
          child.kill("SIGTERM");
        }
      });
    },
  };
}

describe("loredesk packed CLI e2e", () => {
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  it("packs npm tarball, runs npx in a temp dir, imports fixture, drives MCP stdio + REST client, and exports OKF bundle", async () => {
    const tmpRoot = await mkdtemp(join(tmpdir(), "loredesk-e2e-"));
    cleanups.push(() => rm(tmpRoot, { recursive: true, force: true }));

    const packDir = join(tmpRoot, "pack");
    const workDir = join(tmpRoot, "work");
    const npmCache = join(tmpRoot, "npm-cache");
    execFileSync("mkdir", ["-p", packDir, workDir, npmCache]);

    // 1. Build CLI bundle and pack tarball
    execFileSync("pnpm", ["--filter", "loredesk", "build"], {
      cwd: REPO_ROOT,
      stdio: "pipe",
    });
    execFileSync("pnpm", ["--filter", "loredesk", "pack", "--pack-destination", packDir], {
      cwd: REPO_ROOT,
      stdio: "pipe",
    });
    const packedFiles = (await readdir(packDir)).filter((f) => f.endsWith(".tgz"));
    expect(packedFiles).toHaveLength(1);
    const tarball = join(packDir, packedFiles[0] ?? "");

    const npxEnv: NodeJS.ProcessEnv = { ...process.env };
    // Remove pnpm-injected npm_config_* vars that emit warnings under npm/npx.
    for (const key of Object.keys(npxEnv)) {
      if (key.startsWith("npm_config_")) delete npxEnv[key];
    }
    npxEnv.npm_config_cache = npmCache;
    npxEnv.npm_config_update_notifier = "false";
    const dbPath = join(workDir, "lore.db");
    const fixtureDir = join(REPO_ROOT, "fixtures/okf/minimal");

    // 2. Verify CLI version via npx in isolated temp dir
    const versionOut = runNpx(tarball, ["--version"], { cwd: workDir, env: npxEnv });
    expect(versionOut.trim()).toBe("0.1.0");

    // 2b. Verify bundled templates ship in the npm tarball via `loredesk init --template dev`
    const initDbPath = join(workDir, "dev-template.db");
    const initOut = runNpx(tarball, ["init", "--template", "dev", "--db", initDbPath, "--json"], {
      cwd: workDir,
      env: npxEnv,
    });
    const initJson = JSON.parse(initOut) as {
      template: string;
      conceptsImported: number;
      actorsAdded: { id: string; name: string }[];
      warnings: unknown[];
    };
    expect(initJson.template).toBe("dev");
    expect(initJson.conceptsImported).toBeGreaterThanOrEqual(10);
    expect(initJson.warnings).toEqual([]);
    expect(initJson.actorsAdded.map((a) => a.id)).toContain("agent:coder");

    // 3. Start packed HTTP server (first run) and verify friendly banner prints claude mcp add
    const server = await startPackedServer(tarball, dbPath, { cwd: workDir, env: npxEnv });
    cleanups.push(() => server.stop());
    expect(server.banner).toContain("(created)");
    expect(server.banner).toContain(
      "claude mcp add loredesk -- npx -y loredesk mcp --as agent:assistant",
    );

    // Stop briefly to run offline CLI import against the fresh DB, then restart server
    await server.stop();

    const importOut = runNpx(tarball, ["import", fixtureDir, "--db", dbPath, "--as", "human:e2e"], {
      cwd: workDir,
      env: npxEnv,
    });
    expect(importOut).toContain("Imported 2 concept(s)");

    // Restart HTTP server against the populated DB
    const liveServer = await startPackedServer(tarball, dbPath, { cwd: workDir, env: npxEnv });
    cleanups.push(() => liveServer.stop());
    expect(liveServer.banner).toContain("(opened)");

    // 4. Exercise @loredesk/client over REST and verify the bundled static Web UI is served
    const uiRoot = await fetch(`${liveServer.url}/`);
    expect(uiRoot.status).toBe(200);
    expect(uiRoot.headers.get("content-type")).toContain("text/html");
    const uiHtml = await uiRoot.text();
    expect(uiHtml).toContain('<div id="app">');
    const scriptMatch = /src="(\/assets\/[^"]+\.js)"/.exec(uiHtml);
    expect(scriptMatch?.[1]).toBeDefined();
    const assetRes = await fetch(`${liveServer.url}${scriptMatch?.[1] ?? ""}`);
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get("content-type")).toContain("application/javascript");
    const spaRes = await fetch(`${liveServer.url}/concepts/company/pricing`);
    expect(spaRes.status).toBe(200);
    expect(spaRes.headers.get("content-type")).toContain("text/html");

    const restClient = createClient({ baseUrl: liveServer.url, actor: "human:e2e" });
    expect(await restClient.health()).toMatchObject({ ok: true });
    const graphOut = await restClient.graph();
    expect(graphOut.nodes.map((n) => n.id)).toContain("company/pricing");
    const pricing = await restClient.readConcept("company/pricing");
    expect(pricing.id).toBe("company/pricing");

    const proj = await restClient.projectCreate({
      slug: "e2e-project",
      title: "E2E Project",
      goal: "Verify full interface stack",
      kinds: ["epic", "task"],
    });
    expect(proj.id).toBe("projects/e2e-project");

    const task = await restClient.taskCreate({
      title: "Review pricing for e2e",
      body: "Check [pricing](../company/pricing.md).",
      project: "projects/e2e-project",
      assignee: "agent:e2e",
    });

    // 5. Drive the packed MCP stdio server with a real MCP client (proxies to liveServer!)
    const stdioTransport = new StdioClientTransport({
      command: "npx",
      args: ["--yes", "--package", tarball, "loredesk", "mcp", "--as", "agent:e2e", "--db", dbPath],
      cwd: workDir,
      env: npxEnv as Record<string, string>,
    });
    const mcpClient = new Client({ name: "e2e-mcp-client", version: "0.1.0" });
    await mcpClient.connect(stdioTransport);
    let mcpClosed = false;
    const closeMcp = async () => {
      if (mcpClosed) return;
      mcpClosed = true;
      await mcpClient.close();
    };
    cleanups.push(closeMcp);

    const tools = await mcpClient.listTools();
    expect(tools.tools.map((t) => t.name)).toEqual([...TOOL_NAMES]);

    const orientOut = parseToolOutput(
      "orient",
      (await mcpClient.callTool({ name: "orient", arguments: {} })) as ToolCallResult,
    );
    expect(orientOut.actor).toBe("agent:e2e");
    expect(orientOut.my_open_tasks.map((t) => t.id)).toContain(task.id);

    const writeOut = parseToolOutput(
      "write",
      (await mcpClient.callTool({
        name: "write",
        arguments: {
          id: "e2e/note",
          type: "Note",
          title: "E2E Note",
          body: "Created over MCP stdio proxy. Links to [pricing](../company/pricing.md).",
          log: "e2e note",
        },
      })) as ToolCallResult,
    );
    expect(writeOut).toEqual({
      id: "e2e/note",
      version: 1,
      status: "published",
      broken_links: [],
    });

    // Claim and finish the task over MCP stdio
    const claimed = parseToolOutput(
      "task_claim",
      (await mcpClient.callTool({
        name: "task_claim",
        arguments: { id: task.id },
      })) as ToolCallResult,
    );
    expect(claimed.context.map((c) => c.id)).toEqual(["company/pricing"]);

    const finished = parseToolOutput(
      "task_update",
      (await mcpClient.callTool({
        name: "task_update",
        arguments: { id: task.id, state: "done", result: "Pricing reviewed." },
      })) as ToolCallResult,
    );
    expect(finished.state).toBe("done");

    await closeMcp();

    // Verify REST client immediately sees the MCP stdio writes (single-writer proxy)
    const noteViaRest = await restClient.readConcept("e2e/note");
    expect(noteViaRest.author).toBe("agent:e2e");
    expect(noteViaRest.body).toContain("Created over MCP stdio proxy");

    // Verify REST tar.gz export contains the new note
    const tgz = await restClient.exportTarGz();
    expect(gunzipSync(tgz).toString("utf8")).toContain("e2e/note.md");

    await liveServer.stop();

    // 6. Run CLI history, tag, actor add, tasks --mine, and export via npx
    const histOut = runNpx(tarball, ["history", "e2e/note", "--db", dbPath], {
      cwd: workDir,
      env: npxEnv,
    });
    expect(histOut).toContain("v1");
    expect(histOut).toContain("agent:e2e");

    const tagOut = runNpx(tarball, ["tag", "e2e-complete", "--db", dbPath, "--as", "human:e2e"], {
      cwd: workDir,
      env: npxEnv,
    });
    expect(tagOut).toContain("as e2e-complete");

    const actorOut = runNpx(
      tarball,
      ["actor", "add", "agent:ci", "--print-token", "--db", dbPath],
      { cwd: workDir, env: npxEnv },
    );
    expect(actorOut).toMatch(/Token: ld_/);

    const connectOut = runNpx(
      tarball,
      [
        "connect",
        "agent:e2e-remote",
        "--url",
        "https://desk.example.com/",
        "--db",
        dbPath,
        "--json",
      ],
      { cwd: workDir, env: npxEnv },
    );
    const connectJson = JSON.parse(connectOut) as {
      actor: string;
      mode: string;
      mcpUrl: string;
      token: string | null;
      tokenIssued: boolean;
    };
    expect(connectJson.actor).toBe("agent:e2e-remote");
    expect(connectJson.mode).toBe("remote");
    expect(connectJson.mcpUrl).toBe("https://desk.example.com/mcp");
    expect(connectJson.tokenIssued).toBe(true);
    expect(connectJson.token).toMatch(/^ld_/);

    const exportDir = join(workDir, "exported");
    const exportOut = runNpx(tarball, ["export", exportDir, "--db", dbPath], {
      cwd: workDir,
      env: npxEnv,
    });
    expect(exportOut).toContain("Exported");

    // 7. Verify exported OKF bundle
    const indexMd = await readFile(join(exportDir, "index.md"), "utf8");
    const logMd = await readFile(join(exportDir, "log.md"), "utf8");
    const exportedNote = await readFile(join(exportDir, "e2e/note.md"), "utf8");
    const exportedPricing = await readFile(join(exportDir, "company/pricing.md"), "utf8");

    expect(indexMd).toContain('okf_version: "0.1"');
    expect(indexMd).toContain("e2e/note.md");
    expect(indexMd).toContain("company/pricing.md");
    expect(logMd).toContain("# Change Log");

    const parsedNote = parseConceptFile(exportedNote);
    expect(parsedNote.document.type).toBe("Note");
    expect(parsedNote.document.title).toBe("E2E Note");
    expect(parsedNote.document.body).toContain("Created over MCP stdio proxy");

    const parsedPricing = parseConceptFile(exportedPricing);
    expect(parsedPricing.document.type).toBeDefined();
  });
});
