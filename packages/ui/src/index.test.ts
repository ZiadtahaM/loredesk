import { describe, expect, it } from "vitest";
import {
  conceptHref,
  packageName,
  parseRoute,
  projectHref,
  resolveMarkdownConceptLink,
  tasksHref,
} from "./index.js";
import { createApiClient } from "./lib/api.js";
import { isValidActorId, priorityLabel, stripMarkdownSnippet } from "./lib/format.js";

describe("@loredesk/ui", () => {
  it("loads the package entry point", () => {
    expect(packageName).toBe("@loredesk/ui");
  });

  it("parses and builds SPA routes", () => {
    expect(parseRoute("/", "")).toEqual({ page: "home", query: "", folder: "" });
    expect(parseRoute("/", "?q=pricing&under=company")).toEqual({
      page: "home",
      query: "pricing",
      folder: "company",
    });
    expect(parseRoute("/concepts/company/pricing", "")).toEqual({
      page: "concept",
      id: "company/pricing",
      edit: false,
    });
    expect(parseRoute("/concepts/company/pricing", "?edit=1")).toEqual({
      page: "concept",
      id: "company/pricing",
      edit: true,
    });
    expect(parseRoute("/tasks", "?selected=tasks/t-abc123")).toEqual({
      page: "tasks",
      selected: "tasks/t-abc123",
    });
    expect(parseRoute("/projects", "")).toEqual({ page: "projects" });
    expect(parseRoute("/projects/acme", "")).toEqual({
      page: "project",
      slug: "acme",
      id: "projects/acme",
    });
    expect(parseRoute("/graph", "?limit=5000&as_of=c-12")).toEqual({
      page: "graph",
      limit: 5000,
      asOf: "c-12",
    });

    expect(conceptHref("company/pricing")).toBe("/concepts/company/pricing");
    expect(conceptHref("company/pricing", { edit: true })).toBe("/concepts/company/pricing?edit=1");
    expect(projectHref("projects/acme")).toBe("/projects/acme");
    expect(tasksHref("tasks/t-abc123")).toBe("/tasks?selected=tasks%2Ft-abc123");
  });

  it("resolves relative OKF markdown links to concept ids and ignores external links", () => {
    expect(resolveMarkdownConceptLink("../company/pricing.md", "tasks/t-123456")).toBe(
      "company/pricing",
    );
    expect(resolveMarkdownConceptLink("./quote.md#section", "customers/acme/index")).toBe(
      "customers/acme/quote",
    );
    expect(resolveMarkdownConceptLink("https://example.com/foo.md", "company/pricing")).toBe(
      undefined,
    );
    expect(resolveMarkdownConceptLink("#heading", "company/pricing")).toBe(undefined);
  });

  it("validates actor ids and formats priority labels", () => {
    expect(isValidActorId("human:patryk")).toBe(true);
    expect(isValidActorId("agent:sales-1")).toBe(true);
    expect(isValidActorId("invalid")).toBe(false);
    expect(priorityLabel(0)).toBe("P0 Urgent");
    expect(priorityLabel(2)).toBe("P2 Normal");
  });

  it("strips Markdown syntax and frontmatter from search snippets", () => {
    const raw = [
      "---",
      "type: Policy",
      "title: Pricing",
      "---",
      "",
      "## Overview",
      "",
      "- **Standard**: see [Pricing](../company/pricing.md) and *discounts*",
      "1. Run `loredesk search`",
      "",
      "```ts",
      "const limit = 10;",
      "```",
    ].join("\n");
    const plain = stripMarkdownSnippet(raw);
    expect(plain).toBe(
      "Overview Standard: see Pricing and discounts Run loredesk search const limit = 10;",
    );
    expect(plain).not.toContain("##");
    expect(plain).not.toContain("**");
    expect(plain).not.toContain("```");
    expect(plain).not.toContain("../company/pricing.md");
    expect(plain).not.toContain("type: Policy");
  });

  it("uses unambiguous ?view=history and ?view=diff query params in UI API client", async () => {
    const requested: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      requested.push(url);
      if (url.includes("view=history")) {
        return new Response(JSON.stringify({ id: "b", revisions: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ id: "b", from: 1, to: 2, frontmatter: [], patch: "" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof globalThis.fetch;

    try {
      const api = createApiClient("human:patryk", "http://127.0.0.1:4747");
      await api.history("b");
      await api.history("b/history");
      await api.diff("b", 1, 2);
      await api.diff("b/diff", 1, 2);
      expect(requested).toEqual([
        "http://127.0.0.1:4747/api/v1/concepts/b?view=history",
        "http://127.0.0.1:4747/api/v1/concepts/b/history?view=history",
        "http://127.0.0.1:4747/api/v1/concepts/b?view=diff&from=1&to=2",
        "http://127.0.0.1:4747/api/v1/concepts/b/diff?view=diff&from=1&to=2",
      ]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
