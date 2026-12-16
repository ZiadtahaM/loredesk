import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestDesk, type TestDesk } from "../testing.js";
import {
  makeSnippet,
  parseQuery,
  reciprocalRankFusion,
  stemPrefix,
  trigramCoverage,
} from "./query.js";
import { SearchService } from "./search-service.js";

const A = "agent:sales";
let desk: TestDesk;
let search: SearchService;

beforeEach(async () => {
  desk = await createTestDesk();
  search = new SearchService({ storage: desk.storage });
});
afterEach(async () => {
  await desk.storage.close();
});

const ids = async (input: Parameters<SearchService["search"]>[0]) =>
  (await search.search(input)).hits.map((h) => h.id);

describe("query helpers", () => {
  it("normalises, folds and dedupes terms", () => {
    expect(parseQuery("  Rabat, RABAT; Łódź!  zażółć 10% ")).toEqual([
      "rabat",
      "lodz",
      "zazolc",
      "10",
    ]);
    expect(parseQuery("--- ")).toEqual([]);
  });

  it("stems long words only", () => {
    expect(stemPrefix("rabat")).toBe("raba");
    expect(stemPrefix("faktury")).toBe("faktu");
    expect(stemPrefix("vat")).toBeUndefined();
  });

  it("measures trigram coverage", () => {
    expect(trigramCoverage(["approvel"], "needs approval")).toBeCloseTo(4 / 6);
    expect(trigramCoverage(["zebra"], "needs approval")).toBe(0);
  });

  it("fuses ranks with RRF", () => {
    const fused = reciprocalRankFusion([
      ["a", "b", "c"],
      ["b", "c"],
    ]);
    expect([...fused.entries()].sort((x, y) => y[1] - x[1]).map(([id]) => id)).toEqual([
      "b",
      "c",
      "a",
    ]);
    expect(fused.get("a")).toBeCloseTo(1 / 61);
    expect(fused.get("b")).toBeCloseTo(1 / 62 + 1 / 61);
  });

  it("builds snippets around the first match", () => {
    const body = `${"Intro words here. ".repeat(20)}The discount cap is 10% for Łódź. ${"Tail. ".repeat(40)}`;
    const snippet = makeSnippet(["lodz"], body, undefined, 80);
    expect(snippet).toContain("Łódź");
    expect(snippet.startsWith("…")).toBe(true);
    expect(snippet.endsWith("…")).toBe(true);
    expect(makeSnippet(["zzz"], "Body text", "The description")).toBe("The description");

    const mdBody = [
      "---",
      "type: Note",
      "---",
      "",
      "# Pricing Rules",
      "",
      "- **Max discount**: 10% (see [Policy](../company/policy.md))",
      "",
      "```sh",
      "echo approved",
      "```",
    ].join("\n");
    const mdSnippet = makeSnippet(["discount"], mdBody, undefined, 200);
    expect(mdSnippet).toBe("Pricing Rules Max discount: 10% (see Policy) echo approved");
  });
});

describe("SearchService", () => {
  beforeEach(async () => {
    await desk.changes.writeBatch(A, [
      {
        id: "company/pricing",
        type: "Policy",
        title: "Pricing policy",
        description: "How we price",
        tags: ["sales", "finance"],
        body: "Discounts above 10% need approval from Patryk.",
      },
      {
        id: "company/handbook",
        type: "Guide",
        title: "Handbook",
        tags: ["ops"],
        body: "Long text. Somewhere we mention pricing once.",
      },
      {
        id: "customers/acme",
        type: "Customer",
        title: "ACME",
        description: "Pricing negotiations in progress",
        tags: ["sales"],
        body: "Key account.",
      },
      {
        id: "company/draft-ideas",
        type: "Note",
        title: "Pricing ideas",
        status: "draft",
        body: "Raise prices.",
      },
      {
        id: "company/old-pricing",
        type: "Policy",
        title: "Old pricing",
        status: "archived",
        body: "Obsolete.",
      },
    ]);
  });

  it("ranks title over description over body", async () => {
    expect(await ids({ query: "pricing" })).toEqual([
      "company/pricing",
      "customers/acme",
      "company/handbook",
    ]);
  });

  it("returns README hit fields with snippets", async () => {
    const { hits } = await search.search({ query: "approval" });
    expect(hits).toEqual([
      {
        id: "company/pricing",
        type: "Policy",
        title: "Pricing policy",
        description: "How we price",
        snippet: "Discounts above 10% need approval from Patryk.",
        score: expect.any(Number),
      },
    ]);
    expect(hits[0]?.score).toBeGreaterThan(0);
  });

  it("hides drafts by default and archived always", async () => {
    expect(await ids({ query: "pricing" })).not.toContain("company/draft-ideas");
    expect(await ids({ query: "pricing", include_drafts: true })).toContain("company/draft-ideas");
    expect(await ids({ query: "obsolete", include_drafts: true })).toEqual([]);
  });

  it("filters by type, tags and under, and honours limit", async () => {
    expect(await ids({ query: "pricing", type: "Customer" })).toEqual(["customers/acme"]);
    expect(await ids({ query: "pricing", tags: ["sales"] })).toEqual([
      "company/pricing",
      "customers/acme",
    ]);
    expect(await ids({ query: "pricing", tags: ["sales", "finance"] })).toEqual([
      "company/pricing",
    ]);
    expect(await ids({ query: "pricing", under: "customers" })).toEqual(["customers/acme"]);
    expect(await ids({ query: "pricing", under: "customers/" })).toEqual(["customers/acme"]);
    expect(await ids({ query: "pricing", under: "custom" })).toEqual([]);
    expect(await ids({ query: "pricing", limit: 1 })).toEqual(["company/pricing"]);
    expect((await search.search({ query: "pricing", limit: 500 })).hits.length).toBe(3);
  });

  it("matches partial words and typos through trigrams", async () => {
    expect(await ids({ query: "approvel" })).toEqual(["company/pricing"]);
    expect(await ids({ query: "negotiat" })).toEqual(["customers/acme"]);
    expect(await ids({ query: "zebra" })).toEqual([]);
    expect(await ids({ query: "" })).toEqual([]);
  });

  it("does not find deleted or replaced text", async () => {
    await desk.changes.delete(A, { id: "customers/acme" });
    expect(await ids({ query: "negotiations" })).toEqual([]);
    await desk.changes.write(A, {
      id: "company/pricing",
      type: "Policy",
      title: "Cennik",
      body: "Nowe zasady.",
      expected_version: 1,
    });
    expect(await ids({ query: "approval" })).toEqual([]);
    expect(await ids({ query: "zasady" })).toEqual(["company/pricing"]);
  });

  it("searches as_of a past change", async () => {
    await desk.changes.write(A, {
      id: "company/pricing",
      type: "Policy",
      title: "Cennik",
      body: "Nowe zasady.",
      expected_version: 1,
    });
    expect(await ids({ query: "approval", as_of: "c-1" })).toEqual(["company/pricing"]);
    expect(await ids({ query: "pricing", as_of: "c-1" })).toEqual([
      "company/pricing",
      "customers/acme",
      "company/handbook",
    ]);
    expect(await ids({ query: "approvel", as_of: "c-1" })).toEqual(["company/pricing"]);
    expect(await ids({ query: "zasady", as_of: "c-1" })).toEqual([]);
    expect(
      await ids({ query: "pricing", as_of: "c-1", include_drafts: true, under: "company" }),
    ).toEqual(["company/pricing", "company/draft-ideas", "company/handbook"]);
  });
});

describe("Polish fixture", () => {
  beforeEach(async () => {
    await desk.changes.writeBatch(A, [
      {
        id: "sprzedaz/rabaty",
        type: "Policy",
        title: "Zasady udzielania rabatów",
        body: "Maksymalna wysokość rabatu bez zgody zarządu to 10%. Większe rabaty zatwierdza Patryk.",
      },
      {
        id: "finanse/fakturowanie",
        type: "Process",
        title: "Wystawianie dokumentów",
        body: "Każda faktura musi mieć numer zamówienia. Korekty wystawia księgowość w Łodzi.",
      },
      { id: "biuro/kawa", type: "Note", title: "Ekspres do kawy", body: "Czyścimy w piątki." },
    ]);
  });

  it("finds rabatu for rabat", async () => {
    const { hits } = await search.search({ query: "rabat" });
    expect(hits.map((h) => h.id)).toEqual(["sprzedaz/rabaty"]);
    expect(hits[0]?.snippet).toContain("rabat");
  });

  it("finds faktura for faktury", async () => {
    expect(await ids({ query: "faktury" })).toEqual(["finanse/fakturowanie"]);
  });

  it("ignores diacritics including ł", async () => {
    expect(await ids({ query: "lodzi" })).toEqual(["finanse/fakturowanie"]);
    expect(await ids({ query: "ksiegowosc" })).toEqual(["finanse/fakturowanie"]);
    expect(await ids({ query: "piatki" })).toEqual(["biuro/kawa"]);
  });

  it("does not match unrelated documents", async () => {
    expect(await ids({ query: "kawa" })).toEqual(["biuro/kawa"]);
  });
});
