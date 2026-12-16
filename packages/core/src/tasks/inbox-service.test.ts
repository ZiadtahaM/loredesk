import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestDesk, type TestDesk } from "../testing.js";
import { InboxService } from "./inbox-service.js";
import { TaskService } from "./task-service.js";

const AGENT = "agent:sales";
const OTHER = "agent:ops";
const HUMAN = "human:patryk";
const MIN = 60_000;

let desk: TestDesk;
let tasks: TaskService;
let inbox: InboxService;
beforeEach(async () => {
  desk = await createTestDesk("2026-12-15T22:00:00.000Z");
  tasks = new TaskService({ changes: desk.changes });
  inbox = new InboxService({ storage: desk.storage, clock: desk.clock });
});
afterEach(async () => {
  await desk.storage.close();
});

describe("inbox", () => {
  it("agent asks a human: the agent sees task.unblocked exactly once", async () => {
    const { id: quote } = await tasks.taskCreate(HUMAN, { title: "Send ACME quote", body: "" });
    await tasks.taskClaim(AGENT, { id: quote });
    const start = (await inbox.orient(AGENT)).inbox_cursor;
    const ask = await tasks.taskCreate(AGENT, {
      title: "Approve 12% discount",
      body: "",
      assignee: HUMAN,
      blocks: quote,
    });

    // The human is told about the new task assigned to them.
    const human = await inbox.inbox(HUMAN, { since: start });
    expect(human.events.map((e) => [e.kind, e.concept_id])).toEqual([
      ["task.created", ask.id],
      ["task.assigned", ask.id],
      ["task.blocked", quote], // created by the human
    ]);
    expect(human.events[1]?.summary).toBe('"Approve 12% discount" assigned to human:patryk');

    // The agent's own actions are not echoed back.
    const quiet = await inbox.inbox(AGENT, { since: start });
    expect(quiet.events).toEqual([]);

    desk.clock.advance(60 * MIN);
    await tasks.taskClaim(HUMAN, { id: ask.id });
    await tasks.taskUpdate(HUMAN, { id: ask.id, state: "done", result: "Approved." });
    const first = await inbox.inbox(AGENT, { since: quiet.next_cursor });
    expect(first.events.map((e) => [e.kind, e.concept_id, e.actor])).toEqual([
      ["task.claimed", ask.id, HUMAN],
      ["task.done", ask.id, HUMAN],
      ["task.unblocked", quote, HUMAN],
    ]);
    expect(first.events[1]?.summary).toBe(
      'human:patryk finished "Approve 12% discount": Approved.',
    );
    const again = await inbox.inbox(AGENT, { since: first.next_cursor });
    expect(again.events).toEqual([]);
    expect(again.next_cursor).toBe(first.next_cursor);
    const all = await inbox.inbox(AGENT, { since: start });
    expect(all.events.filter((e) => e.kind === "task.unblocked")).toHaveLength(1);

    // An unrelated agent hears nothing.
    expect((await inbox.inbox(OTHER)).events).toEqual([]);
  });

  it("covers assigned, created, comments and expired leases", async () => {
    const assigned = await tasks.taskCreate(HUMAN, {
      title: "For sales",
      body: "",
      assignee: AGENT,
    });
    const mine = await tasks.taskCreate(AGENT, { title: "Mine", body: "" });
    await tasks.taskCreate(HUMAN, { title: "Unrelated", body: "" });
    await tasks.taskUpdate(HUMAN, { id: mine.id, comment: "Looks good" });
    await tasks.taskClaim(AGENT, { id: assigned.id });
    desk.clock.advance(20 * MIN);
    await tasks.expireLeases();
    const result = await inbox.inbox(AGENT);
    expect(result.events.map((e) => [e.kind, e.concept_id, e.actor])).toEqual([
      ["task.created", assigned.id, HUMAN],
      ["task.assigned", assigned.id, HUMAN],
      ["task.commented", mine.id, HUMAN],
      ["lease.expired", assigned.id, "system"],
    ]);
    expect(result.events[2]?.summary).toBe('human:patryk commented on "Mine": Looks good');
    expect(result.events[3]?.summary).toBe('The lease of agent:sales on "For sales" expired');
  });

  it("includes events and comments for tasks the actor currently holds by a live lease", async () => {
    const unassigned = await tasks.taskCreate(HUMAN, {
      title: "Unassigned leased task",
      body: "",
    });
    await tasks.taskClaim(AGENT, { id: unassigned.id });
    const orientView = await inbox.orient(AGENT);
    expect(orientView.my_open_tasks.map((t) => t.id)).toContain(unassigned.id);

    // Another actor comments while AGENT holds the live lease (without being assignee or creator).
    await tasks.taskUpdate(HUMAN, { id: unassigned.id, comment: "Check the latest terms." });
    await tasks.taskUpdate(AGENT, { id: unassigned.id, comment: "On it!" });
    await tasks.taskUpdate(OTHER, { id: unassigned.id, comment: "Also check EU VAT." });

    const sinceClaim = await inbox.inbox(AGENT, { since: orientView.inbox_cursor });
    expect(sinceClaim.events.map((e) => [e.kind, e.concept_id, e.actor])).toEqual([
      ["task.commented", unassigned.id, HUMAN],
      ["task.commented", unassigned.id, OTHER],
    ]);
    expect(sinceClaim.events[0]?.summary).toBe(
      'human:patryk commented on "Unassigned leased task": Check the latest terms.',
    );

    // Full inbox without since also shows the task's events from other actors while the lease is live.
    const full = await inbox.inbox(AGENT);
    expect(full.events.map((e) => [e.kind, e.concept_id, e.actor])).toEqual([
      ["task.created", unassigned.id, HUMAN],
      ["task.commented", unassigned.id, HUMAN],
      ["task.commented", unassigned.id, OTHER],
    ]);

    // Once the lease expires, AGENT no longer holds a live lease and stops receiving new comments.
    desk.clock.advance(20 * MIN);
    await tasks.taskUpdate(HUMAN, { id: unassigned.id, comment: "After lease expiry" });
    const afterExpiry = await inbox.inbox(AGENT, { since: sinceClaim.next_cursor });
    // Note: taskUpdate called expireLeases() first, so AGENT gets lease.expired, not the post-expiry comment.
    expect(afterExpiry.events.map((e) => [e.kind, e.concept_id, e.actor])).toEqual([
      ["lease.expired", unassigned.id, "system"],
    ]);
  });

  it("pages with limit and next_cursor", async () => {
    for (let i = 0; i < 5; i++)
      await tasks.taskCreate(HUMAN, { title: `t${i}`, body: "", assignee: AGENT });
    const page1 = await inbox.inbox(AGENT, { limit: 4 });
    expect(page1.events).toHaveLength(4);
    const page2 = await inbox.inbox(AGENT, { since: page1.next_cursor, limit: 4 });
    const page3 = await inbox.inbox(AGENT, { since: page2.next_cursor, limit: 4 });
    expect(page2.events).toHaveLength(4);
    expect(page3.events).toHaveLength(2);
    const seqs = [...page1.events, ...page2.events, ...page3.events].map((e) => e.seq);
    expect(new Set(seqs).size).toBe(10);
    const head = await desk.storage.get<{ s: number }>("SELECT MAX(seq) AS s FROM events");
    expect(page3.next_cursor).toBe(head?.s);
  });
});

describe("orient", () => {
  it("returns sections, my open tasks, cursor and recent changes", async () => {
    for (const id of ["company/pricing", "company/team", "customers/acme"]) {
      await desk.changes.write(HUMAN, { id, type: "Note", body: "", title: id });
    }
    await desk.changes.write(HUMAN, { id: "readme", type: "Note", body: "" });
    await desk.changes.write(HUMAN, {
      id: "company/old",
      type: "Note",
      body: "",
      status: "archived",
    });
    const urgent = await tasks.taskCreate(HUMAN, {
      title: "Urgent",
      body: "",
      assignee: AGENT,
      priority: 0,
    });
    const normal = await tasks.taskCreate(HUMAN, { title: "Normal", body: "", assignee: AGENT });
    const claimed = await tasks.taskCreate(HUMAN, { title: "Anyone", body: "", priority: 3 });
    await tasks.taskCreate(HUMAN, { title: "Ops", body: "", assignee: OTHER });
    const done = await tasks.taskCreate(HUMAN, { title: "Done", body: "", assignee: AGENT });
    await tasks.taskClaim(AGENT, { id: claimed.id });
    await tasks.taskClaim(AGENT, { id: done.id });
    await tasks.taskUpdate(AGENT, { id: done.id, state: "done", result: "ok" });

    const view = await inbox.orient(AGENT);
    expect(view.actor).toBe(AGENT);
    expect(view.sections).toEqual([
      { path: "company", concepts: 2 },
      { path: "customers", concepts: 1 },
      { path: "tasks", concepts: 5 },
    ]);
    expect(view.my_open_tasks.map((t) => [t.id, t.state])).toEqual([
      [urgent.id, "open"],
      [normal.id, "open"],
      [claimed.id, "claimed"],
    ]);
    expect(view.my_open_tasks[2]).toMatchObject({
      title: "Anyone",
      lease_until: "2026-12-15T22:15:00.000Z",
    });
    const head = await desk.storage.get<{ s: number }>("SELECT MAX(seq) AS s FROM events");
    expect(view.inbox_cursor).toBe(head?.s);
    expect(view.recent_changes).toHaveLength(10);
    expect(view.recent_changes[0]).toMatchObject({
      author: AGENT,
      title: `update task ${done.id}`,
    });
    expect(view.recent_changes.at(-1)).toMatchObject({ id: "c-4", title: "readme", author: HUMAN });

    // The lease runs out: the claimed task is no longer mine, the others stay.
    desk.clock.advance(30 * 60_000);
    expect((await inbox.orient(AGENT)).my_open_tasks.map((t) => t.id)).toEqual([
      urgent.id,
      normal.id,
    ]);
  });
});
