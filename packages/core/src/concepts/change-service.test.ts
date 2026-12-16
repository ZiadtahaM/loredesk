import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestDesk, errorCode, type TestDesk } from "../testing.js";

let desk: TestDesk;
beforeEach(async () => {
  desk = await createTestDesk();
});
afterEach(async () => {
  await desk.storage.close();
});

const AGENT = "agent:sales";

async function ftsIds(query: string): Promise<string[]> {
  const rows = await desk.storage.all<{ concept_id: string }>(
    `SELECT cs.concept_id FROM concepts_fts f JOIN concept_search cs ON cs.rid = f.rowid
     WHERE concepts_fts MATCH ? ORDER BY cs.concept_id`,
    [query],
  );
  return rows.map((r) => r.concept_id);
}

describe("ChangeService.write", () => {
  it("creates a concept as one change with revision, links and event", async () => {
    const result = await desk.changes.write(AGENT, {
      id: "company/pricing",
      type: "Policy",
      title: "Pricing",
      tags: ["sales"],
      extra: { owner: "finance", review: { every: "90d" } },
      body: "Discounts follow the [discount rules](./discounts.md).",
      log: "first draft",
    });
    expect(result).toEqual({
      id: "company/pricing",
      version: 1,
      status: "published",
      broken_links: ["company/discounts"],
      change: "c-1",
    });

    const { concepts, missing } = await desk.changes.read({ ids: ["company/pricing"] });
    expect(missing).toEqual([]);
    expect(concepts[0]).toEqual({
      id: "company/pricing",
      type: "Policy",
      title: "Pricing",
      tags: ["sales"],
      extra: { owner: "finance", review: { every: "90d" } },
      body: "Discounts follow the [discount rules](./discounts.md).",
      status: "published",
      author: AGENT,
      version: 1,
      updated_at: "2026-12-01T09:00:00.000Z",
      links: ["company/discounts"],
    });

    expect(await desk.storage.get("SELECT * FROM actors WHERE id = ?", [AGENT])).toMatchObject({
      kind: "agent",
      name: "sales",
    });
    expect(await desk.storage.all("SELECT id, actor, kind, message FROM changes")).toEqual([
      { id: 1, actor: AGENT, kind: "write", message: "first draft" },
    ]);
    expect(await desk.storage.get("SELECT COUNT(*) AS n FROM concept_revisions")).toEqual({ n: 1 });
    const events = await desk.storage.all<{ kind: string; payload: string }>(
      "SELECT kind, payload FROM events",
    );
    expect(events.map((e) => [e.kind, JSON.parse(e.payload)])).toEqual([
      ["concept.written", { change: "c-1", version: 1, status: "published" }],
    ]);
  });

  it("requires expected_version to update and rejects stale versions", async () => {
    await desk.changes.write(AGENT, { id: "a", type: "Note", body: "one" });
    expect(
      await errorCode(() => desk.changes.write(AGENT, { id: "a", type: "Note", body: "x" })),
    ).toBe("VERSION_CONFLICT");
    const v2 = await desk.changes.write(AGENT, {
      id: "a",
      type: "Note",
      body: "two",
      expected_version: 1,
    });
    expect(v2.version).toBe(2);
    try {
      await desk.changes.write(AGENT, {
        id: "a",
        type: "Note",
        body: "three",
        expected_version: 1,
      });
      expect.unreachable();
    } catch (error) {
      expect(error).toMatchObject({ code: "VERSION_CONFLICT", details: { current_version: 2 } });
    }
    expect(
      await errorCode(() =>
        desk.changes.write(AGENT, { id: "nope", type: "Note", body: "", expected_version: 1 }),
      ),
    ).toBe("VERSION_CONFLICT");
    const { concepts } = await desk.changes.read({ ids: ["a"] });
    expect(concepts[0]).toMatchObject({ body: "two", version: 2 });
  });

  it("keeps omitted optional fields on update", async () => {
    await desk.changes.write(AGENT, {
      id: "a",
      type: "Note",
      title: "T",
      description: "D",
      tags: ["x"],
      extra: { k: 1 },
      status: "draft",
      body: "one",
    });
    await desk.changes.write("human:patryk", {
      id: "a",
      type: "Note",
      body: "two",
      expected_version: 1,
    });
    const [concept] = (await desk.changes.read({ ids: ["a"] })).concepts;
    expect(concept).toMatchObject({
      title: "T",
      description: "D",
      tags: ["x"],
      extra: { k: 1 },
      status: "draft",
      body: "two",
      author: "human:patryk",
    });
  });

  it("does not create a change for a write that changes nothing", async () => {
    await desk.changes.write(AGENT, { id: "a", type: "Note", body: "same" });
    const again = await desk.changes.write(AGENT, {
      id: "a",
      type: "Note",
      body: "same",
      expected_version: 1,
    });
    expect(again).toMatchObject({ version: 1, change: "c-1" });
    expect(await desk.storage.get("SELECT COUNT(*) AS n FROM changes")).toEqual({ n: 1 });
  });

  it("emits concept.status_changed when the status changes", async () => {
    await desk.changes.write(AGENT, { id: "a", type: "Note", body: "x", status: "draft" });
    await desk.changes.write("human:patryk", {
      id: "a",
      type: "Note",
      body: "x",
      status: "published",
      expected_version: 1,
    });
    const kinds = await desk.storage.all<{ kind: string; payload: string }>(
      "SELECT kind, payload FROM events ORDER BY seq",
    );
    expect(kinds.map((k) => k.kind)).toEqual([
      "concept.written",
      "concept.written",
      "concept.status_changed",
    ]);
    expect(JSON.parse(kinds[2]?.payload ?? "{}")).toEqual({
      change: "c-2",
      from: "draft",
      to: "published",
    });
  });

  it("validates ids and actors", async () => {
    expect(
      await errorCode(() => desk.changes.write(AGENT, { id: "Bad", type: "N", body: "" })),
    ).toBe("INVALID_ID");
    expect(
      await errorCode(() => desk.changes.write(AGENT, { id: "a/index", type: "N", body: "" })),
    ).toBe("RESERVED_ID");
    expect(
      await errorCode(() => desk.changes.write("robot", { id: "a", type: "N", body: "" })),
    ).toBe("INVALID_ID");
    expect(await desk.storage.get("SELECT COUNT(*) AS n FROM changes")).toEqual({ n: 0 });
  });
});

describe("links and backlinks", () => {
  it("stay correct after edits", async () => {
    await desk.changes.write(AGENT, {
      id: "notes/a",
      type: "Note",
      body: "See [B](./b.md), [C](./c.md) and [B again](./b.md). [Web](https://x.y)",
    });
    const b = await desk.changes.write(AGENT, {
      id: "notes/b",
      type: "Note",
      body: "Back to [A](a.md)",
    });
    expect(b.broken_links).toEqual([]);

    let read = await desk.changes.read({ ids: ["notes/a", "notes/b"], with_backlinks: true });
    expect(read.concepts.map((c) => [c.id, c.links, c.backlinks])).toEqual([
      ["notes/a", ["notes/b", "notes/c"], ["notes/b"]],
      ["notes/b", ["notes/a"], ["notes/a"]],
    ]);

    const edited = await desk.changes.write(AGENT, {
      id: "notes/a",
      type: "Note",
      body: "Only [C](./c.md) and [D](../other/d.md) now.",
      expected_version: 1,
    });
    expect(edited.broken_links).toEqual(["notes/c", "other/d"]);
    read = await desk.changes.read({ ids: ["notes/b"], with_backlinks: true });
    expect(read.concepts[0]?.backlinks).toEqual([]);
    expect(
      await desk.storage.all("SELECT dst, label FROM links WHERE src = 'notes/a' ORDER BY rowid"),
    ).toEqual([
      { dst: "notes/c", label: "C" },
      { dst: "other/d", label: "D" },
    ]);
  });

  it("read lists unknown ids as missing, once", async () => {
    await desk.changes.write(AGENT, { id: "a", type: "Note", body: "" });
    const result = await desk.changes.read({ ids: ["x", "a", "x"] });
    expect(result.concepts.map((c) => c.id)).toEqual(["a"]);
    expect(result.missing).toEqual(["x"]);
  });
});

describe("full-text index", () => {
  it("finds updated text and not removed text", async () => {
    await desk.changes.write(AGENT, {
      id: "company/pricing",
      type: "Policy",
      title: "Cennik",
      body: "Rabat do 10% bez zgody.",
    });
    expect(await ftsIds("rabat")).toEqual(["company/pricing"]);
    await desk.changes.write(AGENT, {
      id: "company/pricing",
      type: "Policy",
      title: "Pricing in Łódź",
      body: "Discounts need approval.",
      expected_version: 1,
    });
    expect(await ftsIds("rabat")).toEqual([]);
    expect(await ftsIds("cennik")).toEqual([]);
    expect(await ftsIds("approval")).toEqual(["company/pricing"]);
    expect(await ftsIds("lodz")).toEqual(["company/pricing"]);
    expect(await ftsIds("pricing")).toEqual(["company/pricing"]);
    expect(await desk.storage.get("SELECT COUNT(*) AS n FROM concept_search")).toEqual({ n: 1 });
  });
});
