import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@loredesk/client";
import { type Browser, chromium } from "playwright-core";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  type PackedCli,
  packLoredeskCli,
  runNpx,
  type StartedServer,
  startPackedServer,
} from "./helpers.js";

const CHROME_CANDIDATES = [
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
] as const;

const CHROME_LAUNCH_ARGS = [
  "--no-sandbox",
  "--use-angle=swiftshader",
  "--enable-unsafe-swiftshader",
  "--ignore-gpu-blocklist",
];

function findChromeExecutable(): string | undefined {
  const fromEnv = process.env.LOREDESK_E2E_CHROME?.trim();
  if (fromEnv) {
    if (!existsSync(fromEnv)) {
      throw new Error(`LOREDESK_E2E_CHROME points to a non-existent executable: ${fromEnv}`);
    }
    return fromEnv;
  }
  for (const candidate of CHROME_CANDIDATES) {
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

const chromeExecutable = findChromeExecutable();
const skipBrowserSuite =
  chromeExecutable === undefined && process.env.LOREDESK_E2E_SKIP_BROWSER === "1";

const describeUi = skipBrowserSuite ? describe.skip : describe;

describeUi("loredesk Web UI browser e2e", () => {
  let packed: PackedCli | undefined;
  let browser: Browser | undefined;
  const testCleanups: (() => Promise<void>)[] = [];

  beforeAll(async () => {
    if (!chromeExecutable) {
      throw new Error(
        `No system Chrome/Chromium binary found (checked LOREDESK_E2E_CHROME and ${CHROME_CANDIDATES.join(", ")}). Install Chrome/Chromium, set LOREDESK_E2E_CHROME, or set LOREDESK_E2E_SKIP_BROWSER=1 to skip browser UI e2e tests.`,
      );
    }
    packed = await packLoredeskCli("loredesk-ui-e2e-pack-");
    browser = await chromium.launch({
      executablePath: chromeExecutable,
      headless: true,
      args: CHROME_LAUNCH_ARGS,
    });
  }, 180_000);

  afterEach(async () => {
    while (testCleanups.length > 0) {
      await testCleanups.pop()?.();
    }
  });

  afterAll(async () => {
    await browser?.close();
    await packed?.cleanup();
  });

  it("renders UI without login, answers a blocking human task in My tasks, and displays concept and history pages", async () => {
    if (!packed || !browser) {
      throw new Error("Expected packed CLI and browser to be initialized in beforeAll");
    }

    const workDir = await mkdtemp(join(tmpdir(), "loredesk-ui-e2e-work-"));
    testCleanups.push(() => rm(workDir, { recursive: true, force: true }));
    const dbPath = join(workDir, "business.db");

    // Seed desk using the packed CLI's business template
    const initOut = runNpx(
      packed.tarball,
      ["init", "--template", "business", "--db", dbPath, "--json"],
      { cwd: workDir, env: packed.npxEnv },
    );
    const initJson = JSON.parse(initOut) as { template: string; conceptsImported: number };
    expect(initJson.template).toBe("business");
    expect(initJson.conceptsImported).toBeGreaterThanOrEqual(10);

    // Start packed server in local mode (no login) on an ephemeral port
    const server: StartedServer = await startPackedServer(packed.tarball, dbPath, {
      cwd: workDir,
      env: packed.npxEnv,
    });
    testCleanups.push(() => server.stop());

    // Agent side: write a note, create an agent task, and create a blocking human task
    const agentClient = createClient({ baseUrl: server.url, actor: "agent:sales" });
    const writeLog = "record enterprise renewal context";
    await agentClient.write({
      id: "clients/renewal-notes",
      type: "Note",
      title: "Enterprise Renewal Notes",
      body: "Customer requested a 15% multi-year discount. See [Pricing Policy](../company/pricing-policy.md).",
      log: writeLog,
    });

    const agentTaskTitle = "Send enterprise renewal contract";
    const agentTask = await agentClient.taskCreate({
      title: agentTaskTitle,
      body: "Finalize and send renewal contract once discount is approved.",
      project: "projects/acme-q1-deal",
      assignee: "agent:sales",
    });

    const humanTaskTitle = "Approve 15% enterprise renewal discount";
    const humanTask = await agentClient.taskCreate({
      title: humanTaskTitle,
      body: "Exceeds 10% cap in [Pricing Policy](../company/pricing-policy.md). Approve 15% for 2-year term?",
      project: "projects/acme-q1-deal",
      assignee: "human:owner",
      blocks: agentTask.id,
      priority: 1,
    });
    expect(humanTask.blocked_parent).toBe(agentTask.id);

    const beforeTasks = await agentClient.listTasks({ assignee: "agent:sales" });
    const blockedAgentTask = beforeTasks.tasks.find((t) => t.id === agentTask.id);
    expect(blockedAgentTask?.state).toBe("blocked");

    const beforeOrient = await agentClient.orient();
    expect(beforeOrient.my_open_tasks.map((t) => t.id)).not.toContain(agentTask.id);
    const cursorBeforeAnswer = beforeOrient.inbox_cursor;

    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    testCleanups.push(() => context.close());
    const page = await context.newPage();

    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });

    // (a) Open root URL without ?as and without login: app renders cleanly with nav and heading
    await page.goto(`${server.url}/`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { level: 1, name: "Knowledge" }).waitFor({ state: "visible" });
    const primaryNav = page.getByRole("navigation", { name: "Primary navigation" });
    await primaryNav.getByRole("link", { name: /My tasks/ }).waitFor({ state: "visible" });
    await primaryNav.getByRole("link", { name: "Knowledge" }).waitFor({ state: "visible" });
    await primaryNav.getByRole("link", { name: "History" }).waitFor({ state: "visible" });
    await page.getByText("Acting as human:local").waitFor({ state: "visible" });

    // (b) Open My tasks as human:owner and verify the waiting human task appears
    await page.goto(`${server.url}/tasks?as=human:owner`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { level: 1, name: "My tasks" }).waitFor({ state: "visible" });
    const waitingTaskButton = page.getByRole("button", { name: new RegExp(humanTaskTitle) });
    await waitingTaskButton.waitFor({ state: "visible" });
    await waitingTaskButton.click();

    await page
      .getByRole("heading", { level: 2, name: humanTaskTitle })
      .waitFor({ state: "visible" });

    // (c) Submit the human decision and answer note through UI controls
    const answerNote = "Approved 15% for 2-year prepaid commitment.";
    await page.getByText("Approve", { exact: true }).click();
    await page.getByLabel("Note for the agent").fill(answerNote);
    await page.getByRole("button", { name: "Send answer" }).click();

    const statusBanner = page.getByRole("status");
    await statusBanner.waitFor({ state: "visible" });
    expect(await statusBanner.textContent()).toContain("Answered");
    expect(await statusBanner.textContent()).toContain("unblocked");

    // Verify through the agent REST client: human task done + answer recorded,
    // agent task unblocked and ready, and agent inbox contains the answer
    const humanTaskConcept = await agentClient.readConcept(humanTask.id);
    expect(humanTaskConcept.task?.state).toBe("done");
    expect(humanTaskConcept.task?.result).toContain("Approve");
    expect(humanTaskConcept.task?.result).toContain(answerNote);

    const afterTasks = await agentClient.listTasks({ assignee: "agent:sales" });
    const unblockedAgentTask = afterTasks.tasks.find((t) => t.id === agentTask.id);
    expect(unblockedAgentTask?.state).toBe("open");
    expect(unblockedAgentTask?.ready).toBe(true);

    const afterOrient = await agentClient.orient();
    expect(afterOrient.my_open_tasks.map((t) => t.id)).toContain(agentTask.id);

    const agentInbox = await agentClient.inbox({ since: cursorBeforeAnswer });
    const doneEvent = agentInbox.events.find(
      (ev) => ev.kind === "task.done" && ev.concept_id === humanTask.id,
    );
    expect(doneEvent).toBeDefined();
    expect(doneEvent?.actor).toBe("human:owner");
    expect(doneEvent?.summary).toContain("Approve");
    expect(doneEvent?.summary).toContain(answerNote);

    const unblockedEvent = agentInbox.events.find(
      (ev) => ev.kind === "task.unblocked" && ev.concept_id === agentTask.id,
    );
    expect(unblockedEvent).toBeDefined();

    // (d) Open a concept page and assert title + body render; open History and assert entries appear
    await page.goto(`${server.url}/concepts/company/pricing-policy`, {
      waitUntil: "domcontentloaded",
    });
    await page
      .getByRole("heading", { level: 1, name: "Pricing and Discount Policy" })
      .waitFor({ state: "visible" });
    await page.getByText(/Up to 10% off list price/).waitFor({ state: "visible" });
    await page.getByText(/Net-14 from invoice date/).waitFor({ state: "visible" });

    await page
      .getByRole("navigation", { name: "Primary navigation" })
      .getByRole("link", { name: "History" })
      .click();
    await page.getByRole("heading", { level: 1, name: "History" }).waitFor({ state: "visible" });
    await page.getByText(`update task ${humanTask.id}`).waitFor({ state: "visible" });
    await page.getByText(`create task: ${humanTaskTitle}`).waitFor({ state: "visible" });
    await page.getByText(writeLog).waitFor({ state: "visible" });

    expect(consoleErrors, `Unexpected console errors: ${consoleErrors.join("\n")}`).toEqual([]);
    expect(pageErrors, `Unexpected page errors: ${pageErrors.join("\n")}`).toEqual([]);
  }, 60_000);
});
