import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@loredesk/client";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  connectPackedMcpStdio,
  type PackedCli,
  packLoredeskCli,
  parseToolOutput,
  startPackedServer,
  type ToolCallResult,
} from "./helpers.js";

describe("loredesk agent-human loop e2e (packed CLI)", () => {
  let packed: PackedCli | undefined;
  const cleanups: (() => Promise<void>)[] = [];

  beforeAll(async () => {
    packed = await packLoredeskCli("loredesk-loop-e2e-pack-");
  }, 180_000);

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  afterAll(async () => {
    await packed?.cleanup();
  });

  it("completes a full agent-blocks-on-human -> human-answers-via-REST -> agent-unblocks-and-finishes loop over packed MCP stdio", async () => {
    if (!packed) throw new Error("Expected packed CLI in beforeAll");

    const workDir = await mkdtemp(join(tmpdir(), "loredesk-loop-e2e-work-"));
    cleanups.push(() => rm(workDir, { recursive: true, force: true }));
    const dbPath = join(workDir, "loop.db");

    // Start packed HTTP server so the packed MCP stdio process proxies to it (single-writer)
    const server = await startPackedServer(packed.tarball, dbPath, {
      cwd: workDir,
      env: packed.npxEnv,
    });
    cleanups.push(() => server.stop());

    // Spawn packed CLI MCP stdio server as the agent
    const { client: agentMcp, close: closeAgentMcp } = await connectPackedMcpStdio(
      packed.tarball,
      ["--as", "agent:deal-desk", "--db", dbPath],
      { cwd: workDir, env: packed.npxEnv, clientName: "e2e-loop-agent" },
    );
    cleanups.push(closeAgentMcp);

    const initialOrient = parseToolOutput(
      "orient",
      (await agentMcp.callTool({ name: "orient", arguments: {} })) as ToolCallResult,
    );
    expect(initialOrient.actor).toBe("agent:deal-desk");

    // 1. Agent creates its own task over MCP stdio
    const agentTask = parseToolOutput(
      "task_create",
      (await agentMcp.callTool({
        name: "task_create",
        arguments: {
          title: "Send finalized renewal proposal",
          body: "Prepare and dispatch the Q2 renewal quote once discount terms are confirmed.",
          assignee: "agent:deal-desk",
          priority: 1,
        },
      })) as ToolCallResult,
    );
    expect(agentTask.state).toBe("open");
    expect(agentTask.ready).toBe(true);

    // 2. Agent creates a human question task that blocks its own task
    const humanQuestion = parseToolOutput(
      "task_create",
      (await agentMcp.callTool({
        name: "task_create",
        arguments: {
          title: "Approve 18% multi-year renewal discount?",
          body: "Client wants 18% off for a 24-month prepaid renewal. Please approve or counter.",
          assignee: "human:approver",
          blocks: agentTask.id,
          priority: 1,
        },
      })) as ToolCallResult,
    );
    expect(humanQuestion.state).toBe("open");
    expect(humanQuestion.ready).toBe(true);
    expect(humanQuestion.blocked_parent).toBe(agentTask.id);

    // 3. Assert the agent task is now blocked via parsed task_list and absent from my_open_tasks
    const blockedList = parseToolOutput(
      "task_list",
      (await agentMcp.callTool({
        name: "task_list",
        arguments: { assignee: "agent:deal-desk" },
      })) as ToolCallResult,
    );
    const blockedTask = blockedList.tasks.find((t) => t.id === agentTask.id);
    expect(blockedTask).toBeDefined();
    expect(blockedTask?.state).toBe("blocked");

    // Capture cursor before human responds so inbox check verifies only the human's actions
    const orientWhileBlocked = parseToolOutput(
      "orient",
      (await agentMcp.callTool({ name: "orient", arguments: {} })) as ToolCallResult,
    );
    expect(orientWhileBlocked.my_open_tasks.map((t) => t.id)).not.toContain(agentTask.id);
    const cursorBeforeAnswer = orientWhileBlocked.inbox_cursor;

    // 4. Human answers the blocking question via REST as human:approver
    const humanClient = createClient({ baseUrl: server.url, actor: "human:approver" });
    const humanTasks = await humanClient.listTasks({ assignee: "human:approver", state: "open" });
    expect(humanTasks.tasks.map((t) => t.id)).toContain(humanQuestion.id);

    const humanClaimed = await humanClient.taskClaim({ id: humanQuestion.id });
    expect(humanClaimed.task.id).toBe(humanQuestion.id);
    expect(humanClaimed.task.task.state).toBe("claimed");

    const humanAnswer = "Approved 18% for 24-month prepaid.";
    const humanDone = await humanClient.taskUpdate({
      id: humanQuestion.id,
      state: "done",
      result: humanAnswer,
    });
    expect(humanDone.state).toBe("done");
    expect(humanDone.unblocked_parent).toBe(agentTask.id);

    // 5. Agent sees the answer and unblock event in its MCP inbox (parsed via TOOL_CONTRACTS)
    const inboxOut = parseToolOutput(
      "inbox",
      (await agentMcp.callTool({
        name: "inbox",
        arguments: { since: cursorBeforeAnswer },
      })) as ToolCallResult,
    );
    const doneEvent = inboxOut.events.find(
      (ev) => ev.kind === "task.done" && ev.concept_id === humanQuestion.id,
    );
    expect(doneEvent).toBeDefined();
    expect(doneEvent?.actor).toBe("human:approver");
    expect(doneEvent?.summary).toContain(humanAnswer);

    const unblockedEvent = inboxOut.events.find(
      (ev) => ev.kind === "task.unblocked" && ev.concept_id === agentTask.id,
    );
    expect(unblockedEvent).toBeDefined();

    // Agent reads the completed question concept to verify structured answer text
    const readQuestion = parseToolOutput(
      "read",
      (await agentMcp.callTool({
        name: "read",
        arguments: { ids: [humanQuestion.id] },
      })) as ToolCallResult,
    );
    expect(readQuestion.missing).toEqual([]);
    expect(readQuestion.concepts[0]?.task?.state).toBe("done");
    expect(readQuestion.concepts[0]?.task?.result).toBe(humanAnswer);

    // 6. Agent task is unblocked, ready, can be claimed, and completed over MCP stdio
    const unblockedList = parseToolOutput(
      "task_list",
      (await agentMcp.callTool({
        name: "task_list",
        arguments: { assignee: "agent:deal-desk" },
      })) as ToolCallResult,
    );
    const readyTask = unblockedList.tasks.find((t) => t.id === agentTask.id);
    expect(readyTask?.state).toBe("open");
    expect(readyTask?.ready).toBe(true);

    const agentClaimed = parseToolOutput(
      "task_claim",
      (await agentMcp.callTool({
        name: "task_claim",
        arguments: { id: agentTask.id },
      })) as ToolCallResult,
    );
    expect(agentClaimed.task.id).toBe(agentTask.id);
    expect(agentClaimed.task.task.state).toBe("claimed");
    expect(agentClaimed.task.task.lease_owner).toBe("agent:deal-desk");

    const finalResult = `Sent Q2 renewal quote applying human decision: ${humanAnswer}`;
    const agentCompleted = parseToolOutput(
      "task_update",
      (await agentMcp.callTool({
        name: "task_update",
        arguments: {
          id: agentTask.id,
          state: "done",
          result: finalResult,
        },
      })) as ToolCallResult,
    );
    expect(agentCompleted.id).toBe(agentTask.id);
    expect(agentCompleted.state).toBe("done");

    await closeAgentMcp();

    // Confirm final persisted state via REST
    const completedViaRest = await humanClient.readConcept(agentTask.id);
    expect(completedViaRest.task?.state).toBe("done");
    expect(completedViaRest.task?.result).toBe(finalResult);
  });
});
