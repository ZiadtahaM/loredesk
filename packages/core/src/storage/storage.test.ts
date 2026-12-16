import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createFakeClock } from "../clock.js";
import { loadBundledMigrations, migrate } from "./migrate.js";
import { openDatabase } from "./open.js";
import { openSqliteStorage } from "./sqlite.js";
import type { Storage } from "./types.js";

const opened: Storage[] = [];
afterEach(async () => {
  for (const s of opened.splice(0)) await s.close();
});

function memory(): Storage {
  const s = openSqliteStorage();
  opened.push(s);
  return s;
}

describe("sqlite storage", () => {
  it("runs, gets and lists rows", async () => {
    const s = memory();
    await s.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT)");
    const r = await s.run("INSERT INTO t (name) VALUES (?)", ["a"]);
    expect(r).toEqual({ changes: 1, lastInsertRowid: 1 });
    await s.run("INSERT INTO t (name) VALUES (?)", ["b"]);
    expect(await s.get<{ name: string }>("SELECT name FROM t WHERE id = ?", [2])).toMatchObject({
      name: "b",
    });
    expect((await s.all("SELECT * FROM t")).length).toBe(2);
    expect(await s.get("SELECT * FROM t WHERE id = 99")).toBeUndefined();
  });

  it("rolls back a failed transaction", async () => {
    const s = memory();
    await s.exec("CREATE TABLE t (id INTEGER PRIMARY KEY)");
    await expect(
      s.transaction(async (tx) => {
        await tx.run("INSERT INTO t (id) VALUES (1)");
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await s.all("SELECT * FROM t")).toEqual([]);
  });

  it("nested transactions use savepoints", async () => {
    const s = memory();
    await s.exec("CREATE TABLE t (id INTEGER PRIMARY KEY)");
    await s.transaction(async (tx) => {
      await tx.run("INSERT INTO t (id) VALUES (1)");
      await expect(
        tx.transaction(async (inner) => {
          await inner.run("INSERT INTO t (id) VALUES (2)");
          throw new Error("inner");
        }),
      ).rejects.toThrow("inner");
      await tx.transaction(async (inner) => {
        await inner.run("INSERT INTO t (id) VALUES (3)");
      });
    });
    const ids = (await s.all<{ id: number }>("SELECT id FROM t ORDER BY id")).map((r) => r.id);
    expect(ids).toEqual([1, 3]);
  });

  it("serialises concurrent transactions on one connection", async () => {
    const s = memory();
    await s.exec("CREATE TABLE counter (n INTEGER NOT NULL); INSERT INTO counter VALUES (0)");
    const bump = () =>
      s.transaction(async (tx) => {
        const row = await tx.get<{ n: number }>("SELECT n FROM counter");
        await new Promise((resolve) => setTimeout(resolve, 1));
        await tx.run("UPDATE counter SET n = ?", [(row?.n ?? 0) + 1]);
      });
    await Promise.all(Array.from({ length: 20 }, bump));
    expect(await s.get("SELECT n FROM counter")).toMatchObject({ n: 20 });
  });

  it("enforces foreign keys", async () => {
    const s = memory();
    await s.exec("CREATE TABLE p (id TEXT PRIMARY KEY); CREATE TABLE c (p TEXT REFERENCES p(id))");
    await expect(s.run("INSERT INTO c VALUES ('missing')")).rejects.toThrow(/FOREIGN KEY/);
  });
});

describe("migrations", () => {
  it("migrates a fresh database and re-running is a no-op", async () => {
    const s = memory();
    const clock = createFakeClock();
    const migrations = await loadBundledMigrations();
    expect(migrations[0]?.id).toBe("001_init");
    const first = await migrate(s, migrations, clock.now);
    expect(first).toEqual(migrations.map((m) => m.id));
    const second = await migrate(s, migrations, clock.now);
    expect(second).toEqual([]);
    const tables = (
      await s.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
    ).map((r) => r.name);
    for (const t of [
      "actors",
      "changes",
      "concepts",
      "concept_revisions",
      "tags",
      "links",
      "concepts_fts",
      "projects",
      "tasks",
      "task_deps",
      "events",
      "scratch",
    ]) {
      expect(tables).toContain(t);
    }
  });

  it("FTS5 query works", async () => {
    const s = memory();
    await migrate(s, await loadBundledMigrations(), createFakeClock().now);
    const { lastInsertRowid } = await s.run("INSERT INTO concept_search (concept_id) VALUES (?)", [
      "company/pricing",
    ]);
    await s.run(
      "INSERT INTO concepts_fts (rowid, id, title, description, tags, body) VALUES (?, ?, ?, ?, ?, ?)",
      [
        lastInsertRowid,
        "company/pricing",
        "Pricing",
        "How we price",
        "sales",
        "Discounts are capped",
      ],
    );
    const hits = await s.all<{ concept_id: string }>(
      `SELECT cs.concept_id FROM concepts_fts f JOIN concept_search cs ON cs.rid = f.rowid
       WHERE concepts_fts MATCH ? ORDER BY bm25(concepts_fts)`,
      ["discounts"],
    );
    expect(hits.map((h) => h.concept_id)).toEqual(["company/pricing"]);
    await s.run("DELETE FROM concepts_fts WHERE rowid = ?", [lastInsertRowid]);
    expect(
      await s.all("SELECT rowid FROM concepts_fts WHERE concepts_fts MATCH 'discounts'"),
    ).toEqual([]);
  });

  it("openDatabase migrates a file database once", async () => {
    const dir = await mkdtemp(join(tmpdir(), "loredesk-"));
    try {
      const path = join(dir, "lore.db");
      const a = await openDatabase({ path });
      await a.close();
      const b = await openDatabase({ path });
      const rows = await b.all("SELECT id FROM schema_migrations");
      expect(rows.length).toBe((await loadBundledMigrations()).length);
      await b.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("003 backfills the trigram index for concepts written before it", async () => {
    const s = memory();
    const all = await loadBundledMigrations();
    const now = createFakeClock().now;
    await migrate(
      s,
      all.filter((m) => m.id < "003"),
      now,
    );
    await s.run(
      "INSERT INTO concepts (id, type, title, tags, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ["company/pricing", "Policy", "Pricing", '["sales"]', "Discounts", "t", "t"],
    );
    await s.run("INSERT INTO concept_search (concept_id) VALUES ('company/pricing')");
    expect(
      await migrate(
        s,
        all.filter((m) => m.id < "004"),
        now,
      ),
    ).toEqual(["003_search_trigram"]);
    const hits = await s.all<{ concept_id: string }>(
      `SELECT cs.concept_id FROM concepts_fts_tri f JOIN concept_search cs ON cs.rid = f.rowid
       WHERE concepts_fts_tri MATCH 'scount'`,
    );
    expect(hits.map((h) => h.concept_id)).toEqual(["company/pricing"]);
  });
});
