import { describe, expect, it } from "vitest";
import { createFakeClock } from "./clock.js";
import { createDesk } from "./desk.js";
import type { LoredeskError } from "./errors.js";
import { openDatabase } from "./storage/open.js";

describe("ActorService and ChangeService draft-only mode", () => {
  it("registers actors, issues verifiable bearer tokens, and lists actors", async () => {
    const clock = createFakeClock("2026-12-16T10:00:00.000Z");
    const storage = await openDatabase({ path: ":memory:", clock });
    const desk = createDesk({ storage, clock });
    try {
      const a1 = await desk.actors.addActor("agent:sales", { withToken: true });
      expect(a1.id).toBe("agent:sales");
      expect(a1.kind).toBe("agent");
      expect(a1.name).toBe("sales");
      expect(a1.has_token).toBe(true);
      expect(a1.token).toMatch(/^ld_/);

      expect(await desk.actors.resolveToken(a1.token ?? "")).toBe("agent:sales");
      expect(await desk.actors.resolveToken("ld_wrong")).toBeUndefined();

      const h1 = await desk.actors.addActor("human:patryk", { name: "Patryk" });
      expect(h1.has_token).toBe(false);
      expect(h1.token).toBeUndefined();

      const all = await desk.actors.listActors();
      expect(all.map((a) => ({ id: a.id, name: a.name, has_token: a.has_token }))).toEqual([
        { id: "agent:sales", name: "sales", has_token: true },
        { id: "human:patryk", name: "Patryk", has_token: false },
      ]);
    } finally {
      await desk.close();
    }
  });

  it("enforces agentWrites='draft' for agents while still letting humans publish", async () => {
    const clock = createFakeClock("2026-12-16T10:00:00.000Z");
    const storage = await openDatabase({ path: ":memory:", clock });
    const desk = createDesk({ storage, clock, agentWrites: "draft" });
    try {
      // Omitted status defaults to draft for agents
      const draft = await desk.changes.write("agent:sales", {
        id: "company/quote",
        type: "Concept",
        body: "Draft quote",
      });
      expect(draft.status).toBe("draft");

      // Agent trying to publish fails with FORBIDDEN
      await expect(
        desk.changes.write("agent:sales", {
          id: "company/quote",
          type: "Concept",
          body: "Published quote",
          status: "published",
          expected_version: 1,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" } satisfies Partial<LoredeskError>);

      // Human can publish
      const published = await desk.changes.write("human:patryk", {
        id: "company/quote",
        type: "Concept",
        body: "Approved quote",
        status: "published",
        expected_version: 1,
      });
      expect(published.status).toBe("published");

      // listChanges filters by actor and kind
      const allChanges = await desk.changes.listChanges();
      expect(allChanges).toHaveLength(2);
      expect(allChanges[0]?.actor).toBe("human:patryk");

      const agentOnly = await desk.changes.listChanges({ actor: "agent:sales", kind: "write" });
      expect(agentOnly).toHaveLength(1);
      expect(agentOnly[0]?.id).toBe("c-1");
    } finally {
      await desk.close();
    }
  });
});
