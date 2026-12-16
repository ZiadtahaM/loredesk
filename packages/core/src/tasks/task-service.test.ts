import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestDesk, errorCode, type TestDesk } from "../testing.js";
import { ProjectService } from "./project-service.js";
import { TaskService } from "./task-service.js";

const AGENT = "agent:sales";
const OTHER = "agent:ops";
const HUMAN = "human:patryk";
const MIN = 60_000;

let desk: TestDesk;
let tasks: TaskService;
let projects: ProjectService;
beforeEach(async () => {
  desk = await createTestDesk("2026-12-15T22:00:00.000Z");
  tasks = new TaskService({ changes: desk.changes });
  projects = new ProjectService({ changes: desk.changes });
});
afterEach(async () => {
  await desk.storage.close();
});

async function task(id: string) {
  const [concept] = (await desk.changes.read({ ids: [id] })).concepts;
  if (!concept?.task) throw new Error(`no task ${id}`);
  return concept.task;
}

async function eventKinds(): Promise<string[]> {
  const rows = await desk.storage.all<{ kind: string }>(
    "SELECT kind FROM events WHERE kind <> 'concept.written' ORDER BY seq",
  );
  return rows.map((r) => r.kind);
}

describe("task_create", () => {
  it("creates an open Task concept with task fields", async () => {
    await projects.projectCreate(HUMAN, { slug: "acme-q1-deal", title: "ACME", goal: "" });
    const created = await tasks.taskCreate(AGENT, {
      title: "Draft quote",
      body: "Use the [pricing](../company/pricing.md).",
      project: "projects/acme-q1-deal",
      assignee: OTHER,
      priority: 1,
      due: "2026-12-17",
      tags: ["sales"],
      refs: [{ type: "doc", url: "https://x.y/quote" }],
    });
    expect(created).toEqual({
      id: expect.stringMatching(/^tasks\/t-[a-z2-7]{6}$/),
      state: "open",
      ready: true,
    });
    const [concept] = (await desk.changes.read({ ids: [created.id] })).concepts;
    expect(concept).toMatchObject({
      type: "Task",
      title: "Draft quote",
      tags: ["sales"],
      links: ["company/pricing"],
      task: {
        kind: "task",
        state: "open",
        assignee: OTHER,
        created_by: AGENT,
        project: "projects/acme-q1-deal",
        priority: 1,
        due: "2026-12-17",
        refs: [{ type: "doc", url: "https://x.y/quote" }],
        depends_on: [],
        ready: true,
      },
    });
    expect(await eventKinds()).toEqual(["project.created", "task.created", "task.assigned"]);
  });

  it("validates project, kind, blocks and actors", async () => {
    expect(
      await errorCode(() =>
        tasks.taskCreate(AGENT, { title: "x", body: "", project: "projects/none" }),
      ),
    ).toBe("NOT_FOUND");
    expect(
      await errorCode(() => tasks.taskCreate(AGENT, { title: "x", body: "", kind: "epic" })),
    ).toBe("INVALID_KIND");
    expect(
      await errorCode(() =>
        tasks.taskCreate(AGENT, { title: "x", body: "", blocks: "tasks/t-aaaaaa" }),
      ),
    ).toBe("NOT_FOUND");
    expect(
      await errorCode(() => tasks.taskCreate(AGENT, { title: "x", body: "", assignee: "patryk" })),
    ).toBe("INVALID_ID");
    expect(await desk.storage.get("SELECT COUNT(*) AS n FROM tasks")).toEqual({ n: 0 });
  });
});

describe("task_claim", () => {
  it("two racing claimers on one task: exactly one wins", async () => {
    const { id } = await tasks.taskCreate(HUMAN, { title: "Only one", body: "" });
    const results = await Promise.allSettled([
      tasks.taskClaim(AGENT, { id }),
      tasks.taskClaim(OTHER, { id }),
    ]);
    const won = results.filter((r) => r.status === "fulfilled");
    const lost = results.filter((r) => r.status === "rejected");
    expect(won.length).toBe(1);
    expect(lost.length).toBe(1);
    expect((lost[0] as PromiseRejectedResult).reason).toMatchObject({ code: "LEASE_HELD" });
    expect((await task(id)).lease_owner).toBe(AGENT);
  });

  it("two racing queue claimers with one task: the other gets NOTHING_TO_CLAIM", async () => {
    await tasks.taskCreate(HUMAN, { title: "Only one", body: "" });
    const results = await Promise.allSettled([tasks.taskClaim(AGENT), tasks.taskClaim(OTHER)]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(lost.reason).toMatchObject({ code: "NOTHING_TO_CLAIM" });
  });

  it("hands out the next best task: priority, due, mine first, oldest", async () => {
    const low = await tasks.taskCreate(HUMAN, { title: "low", body: "", priority: 3 });
    desk.clock.advance(MIN);
    const late = await tasks.taskCreate(HUMAN, {
      title: "late",
      body: "",
      priority: 1,
      due: "2027-01-10",
    });
    const soon = await tasks.taskCreate(HUMAN, {
      title: "soon",
      body: "",
      priority: 1,
      due: "2026-12-20",
    });
    const anyone = await tasks.taskCreate(HUMAN, { title: "anyone", body: "", priority: 2 });
    const mine = await tasks.taskCreate(HUMAN, {
      title: "mine",
      body: "",
      priority: 2,
      assignee: AGENT,
    });
    await tasks.taskCreate(HUMAN, { title: "not mine", body: "", priority: 0, assignee: OTHER });
    const order: string[] = [];
    for (let i = 0; i < 5; i++) order.push((await tasks.taskClaim(AGENT)).task.id);
    expect(order).toEqual([soon.id, late.id, mine.id, anyone.id, low.id]);
    expect(await errorCode(() => tasks.taskClaim(AGENT))).toBe("NOTHING_TO_CLAIM");
  });

  it("returns the task with lease and enforces assignment", async () => {
    const { id } = await tasks.taskCreate(HUMAN, { title: "For ops", body: "", assignee: OTHER });
    expect(await errorCode(() => tasks.taskClaim(AGENT, { id }))).toBe("NOT_ASSIGNED_TO_YOU");
    const claim = await tasks.taskClaim(OTHER, { id, lease_seconds: 600 });
    expect(claim.task.task).toMatchObject({
      state: "claimed",
      lease_owner: OTHER,
      lease_until: "2026-12-15T22:10:00.000Z",
    });
    expect(claim.context).toEqual([]);
    expect(claim.scratch).toEqual({});
    // Re-claiming your own task renews the lease without a new revision.
    desk.clock.advance(5 * MIN);
    const again = await tasks.taskClaim(OTHER, { id });
    expect(again.task.task.lease_until).toBe("2026-12-15T22:20:00.000Z");
    expect(again.task.version).toBe(2);
    expect(await errorCode(() => tasks.taskClaim(OTHER, { id: "tasks/t-zzzzzz" }))).toBe(
      "NOT_FOUND",
    );
  });

  it("caps leases at 7200 seconds", async () => {
    const { id } = await tasks.taskCreate(HUMAN, { title: "x", body: "" });
    const claim = await tasks.taskClaim(AGENT, { id, lease_seconds: 999_999 });
    expect(claim.task.task.lease_until).toBe("2026-12-16T00:00:00.000Z");
  });
});

describe("task_claim context", () => {
  it("returns linked concepts in link order, skipping broken links", async () => {
    await desk.changes.write(HUMAN, {
      id: "company/pricing",
      type: "Policy",
      body: "Prices",
      title: "Pricing",
    });
    await desk.changes.write(HUMAN, {
      id: "customers/acme",
      type: "Customer",
      body: "ACME",
      title: "ACME",
    });
    await desk.changes.write(HUMAN, { id: "company/discounts", type: "Policy", body: "Max 10%" });
    const { id } = await tasks.taskCreate(HUMAN, {
      title: "Quote",
      body: [
        "For [ACME](../customers/acme.md), see [discounts](../company/discounts.md)",
        "and the [old sheet](../company/sheet.md) plus [pricing](../company/pricing.md).",
        "Again: [ACME](../customers/acme.md). External: [x](https://example.com).",
      ].join("\n"),
    });
    const claim = await tasks.taskClaim(AGENT, { id });
    expect(claim.task.links).toEqual([
      "customers/acme",
      "company/discounts",
      "company/sheet",
      "company/pricing",
    ]);
    expect(claim.context.map((c) => c.id)).toEqual([
      "customers/acme",
      "company/discounts",
      "company/pricing",
    ]);
    expect(claim.context[0]).toMatchObject({
      type: "Customer",
      body: "ACME",
      title: "ACME",
      version: 1,
    });
  });

  it("caps context at 10 concepts", async () => {
    const links: string[] = [];
    for (let i = 0; i < 12; i++) {
      await desk.changes.write(HUMAN, { id: `notes/n${i}`, type: "Note", body: "" });
      links.push(`[n${i}](../notes/n${i}.md)`);
    }
    const { id } = await tasks.taskCreate(HUMAN, { title: "Many", body: links.join(" ") });
    const claim = await tasks.taskClaim(AGENT, { id });
    expect(claim.context.map((c) => c.id)).toEqual(
      Array.from({ length: 10 }, (_, i) => `notes/n${i}`),
    );
  });
});

describe("leases", () => {
  it("expire after 15 minutes and are checked on every read path", async () => {
    const { id } = await tasks.taskCreate(HUMAN, { title: "x", body: "" });
    await tasks.taskClaim(AGENT, { id });
    desk.clock.advance(14 * MIN);
    expect(await errorCode(() => tasks.taskClaim(OTHER, { id }))).toBe("LEASE_HELD");
    expect((await task(id)).state).toBe("claimed");
    desk.clock.advance(2 * MIN);
    // read shows the expiry before anything is written
    expect(await task(id)).toMatchObject({ state: "open" });
    expect((await task(id)).lease_owner).toBeUndefined();
    const claim = await tasks.taskClaim(OTHER, { id });
    expect(claim.task.task.lease_owner).toBe(OTHER);
    expect(await eventKinds()).toEqual([
      "task.created",
      "task.claimed",
      "lease.expired",
      "task.claimed",
    ]);
    const expiry = await desk.storage.get(
      "SELECT actor, kind, message FROM changes WHERE message = 'lease expired'",
    );
    expect(expiry).toEqual({ actor: null, kind: "task", message: "lease expired" });
  });

  it("can be extended by the holder only", async () => {
    const { id } = await tasks.taskCreate(HUMAN, { title: "x", body: "" });
    expect(await errorCode(() => tasks.taskUpdate(AGENT, { id, extend_lease_seconds: 60 }))).toBe(
      "INVALID_TRANSITION",
    );
    await tasks.taskClaim(AGENT, { id });
    expect(await errorCode(() => tasks.taskUpdate(OTHER, { id, extend_lease_seconds: 60 }))).toBe(
      "LEASE_HELD",
    );
    await tasks.taskUpdate(AGENT, { id, extend_lease_seconds: 600 });
    expect((await task(id)).lease_until).toBe("2026-12-15T22:25:00.000Z");
  });
});

describe("task_update", () => {
  it("releases, completes with result and cancels", async () => {
    const { id } = await tasks.taskCreate(HUMAN, { title: "x", body: "" });
    expect(await errorCode(() => tasks.taskUpdate(AGENT, { id, state: "open" }))).toBe(
      "INVALID_TRANSITION",
    );
    await tasks.taskClaim(AGENT, { id });
    expect(await errorCode(() => tasks.taskUpdate(OTHER, { id, state: "done", result: "x" }))).toBe(
      "LEASE_HELD",
    );
    expect(await tasks.taskUpdate(AGENT, { id, state: "open" })).toEqual({ id, state: "open" });
    expect((await task(id)).lease_owner).toBeUndefined();
    await tasks.taskClaim(AGENT, { id });
    expect(await errorCode(() => tasks.taskUpdate(AGENT, { id, state: "done" }))).toBe(
      "INVALID_TRANSITION",
    );
    expect(await errorCode(() => tasks.taskUpdate(AGENT, { id, result: "x" }))).toBe(
      "INVALID_TRANSITION",
    );
    expect(await tasks.taskUpdate(AGENT, { id, state: "done", result: "Sent." })).toEqual({
      id,
      state: "done",
    });
    expect(await task(id)).toMatchObject({ state: "done", result: "Sent." });
    expect(await errorCode(() => tasks.taskUpdate(AGENT, { id, state: "cancelled" }))).toBe(
      "INVALID_TRANSITION",
    );
    expect(await errorCode(() => tasks.taskUpdate(AGENT, { id, reassign: OTHER }))).toBe(
      "INVALID_TRANSITION",
    );

    const other = await tasks.taskCreate(HUMAN, { title: "y", body: "" });
    expect(await tasks.taskUpdate(HUMAN, { id: other.id, state: "cancelled" })).toEqual({
      id: other.id,
      state: "cancelled",
    });
    expect(await eventKinds()).toContain("task.cancelled");
  });

  it("reassigns and comments", async () => {
    const { id } = await tasks.taskCreate(HUMAN, { title: "x", body: "" });
    const before = await desk.storage.get<{ n: number }>("SELECT COUNT(*) AS n FROM changes");
    await tasks.taskUpdate(HUMAN, { id, comment: "Any news?" });
    expect(await desk.storage.get("SELECT COUNT(*) AS n FROM changes")).toEqual(before);
    await tasks.taskUpdate(HUMAN, { id, reassign: OTHER, comment: "Ops, please" });
    expect((await task(id)).assignee).toBe(OTHER);
    const events = await desk.storage.all<{ kind: string; payload: string }>(
      "SELECT kind, payload FROM events WHERE kind IN ('task.commented', 'task.assigned') ORDER BY seq",
    );
    expect(events.map((e) => [e.kind, JSON.parse(e.payload)])).toEqual([
      ["task.commented", { title: "x", comment: "Any news?" }],
      ["task.assigned", { title: "x", assignee: OTHER, previous: null }],
      ["task.commented", { title: "x", comment: "Ops, please" }],
    ]);
  });
});

describe("agent asks a human (README scenario)", () => {
  it("blocks the agent task until the human answers, then the agent resumes", async () => {
    const { id: quote } = await tasks.taskCreate(HUMAN, {
      title: "Send ACME quote",
      body: "",
      assignee: AGENT,
    });
    await tasks.taskClaim(AGENT, { id: quote });

    desk.clock.advance(5 * MIN);
    const ask = await tasks.taskCreate(AGENT, {
      title: "Approve 12% discount for ACME",
      body: "Our policy caps discounts at 10% without approval.",
      assignee: HUMAN,
      blocks: quote,
      priority: 1,
    });
    expect(ask).toMatchObject({ state: "open", blocked_parent: quote });
    expect(await task(quote)).toMatchObject({ state: "blocked" });
    expect((await task(quote)).lease_owner).toBeUndefined();
    expect(await errorCode(() => tasks.taskClaim(AGENT, { id: quote }))).toBe("INVALID_TRANSITION");

    // Hours later (leases long gone) the human answers from the UI.
    desk.clock.advance(6 * 60 * MIN);
    const done = await tasks.taskUpdate(HUMAN, {
      id: ask.id,
      state: "done",
      result: "Approved, 12% is fine.",
    });
    expect(done).toEqual({ id: ask.id, state: "done", unblocked_parent: quote });
    expect(await task(quote)).toMatchObject({ state: "open" });

    const resumed = await tasks.taskClaim(AGENT);
    expect(resumed.task.id).toBe(quote);
    await tasks.taskUpdate(AGENT, { id: quote, state: "done", result: "Quote sent with 12%." });
    expect(await eventKinds()).toEqual([
      "task.created",
      "task.assigned",
      "task.claimed",
      "task.created",
      "task.assigned",
      "task.blocked",
      "task.done",
      "task.unblocked",
      "task.claimed",
      "task.done",
    ]);
    // Task history is versioned like any concept.
    const history = await desk.changes.history(quote);
    expect(history.map((h) => h.version)).toEqual([6, 5, 4, 3, 2, 1]);
    const [blockedThen] = (await desk.changes.read({ ids: [quote], as_of: "c-3" })).concepts;
    expect(blockedThen?.task?.state).toBe("blocked");
  });

  it("waits for every blocking task", async () => {
    const { id: main } = await tasks.taskCreate(AGENT, { title: "main", body: "" });
    const a = await tasks.taskCreate(AGENT, { title: "a", body: "", blocks: main });
    const b = await tasks.taskCreate(AGENT, { title: "b", body: "", blocks: main });
    expect(await tasks.taskUpdate(HUMAN, { id: a.id, state: "done", result: "ok" })).toEqual({
      id: a.id,
      state: "done",
    });
    expect((await task(main)).state).toBe("blocked");
    expect(await tasks.taskUpdate(HUMAN, { id: b.id, state: "cancelled" })).toEqual({
      id: b.id,
      state: "cancelled",
      unblocked_parent: main,
    });
    expect((await task(main)).state).toBe("open");
  });
});
