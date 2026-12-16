import { describe, expect, it } from "vitest";
import { extractLinks, resolveLinkTarget } from "./links.js";

describe("resolveLinkTarget", () => {
  it.each([
    ["../a/b.md", "x/y/z", "x/a/b"],
    ["./c.md", "x/y", "x/c"],
    ["c.md", "x/y", "x/c"],
    ["../../c.md", "x/y/z", "c"],
    ["/company/pricing.md", "deep/down/here", "company/pricing"],
    ["./c.md#section", "x/y", "x/c"],
    ["./c.md?x=1", "x/y", "x/c"],
    ["../company/pricing", "customers/acme", "company/pricing"],
    ["./C.MD", "x/y", undefined],
    ["../../../up.md", "x/y", undefined],
    ["https://example.com/a.md", "x", undefined],
    ["mailto:a@b.c", "x", undefined],
    ["//cdn.example.com/a.md", "x", undefined],
    ["#anchor", "x", undefined],
    ["./image.png", "x", undefined],
    ["./Foo Bar.md", "x", undefined],
    ["./caf%C3%A9.md", "x", undefined],
    ["./my%2Dnote.md", "x/y", "x/my-note"],
  ])("%s from %s -> %s", (url, from, expected) => {
    expect(resolveLinkTarget(url, from)).toBe(expected);
  });
});

describe("extractLinks", () => {
  it("keeps anchor text as label and ignores titles", () => {
    const body =
      'The quote is in [ACME quote](../customers/acme/quote-2026-12.md "Quote").\n' +
      "Our [discount *policy*](../company/pricing.md#caps) caps discounts.";
    expect(extractLinks(body, "tasks/t-abcdef")).toEqual([
      { dst: "customers/acme/quote-2026-12", label: "ACME quote" },
      { dst: "company/pricing", label: "discount policy" },
    ]);
  });

  it("ignores external links and links in code", () => {
    const body = [
      "See [site](https://example.com) and <https://example.com/x.md>.",
      "Inline `[not](./a.md)` code.",
      "```md",
      "[fenced](./b.md)",
      "```",
      "    [indented](./c.md)",
      "",
      "Real [one](./d.md).",
    ].join("\n");
    expect(extractLinks(body, "x/y")).toEqual([{ dst: "x/d", label: "one" }]);
  });

  it("resolves reference links and dedupes by target and label", () => {
    const body = "[A][ref], [A][ref], [B](./t.md), [B](./t.md)\n\n[ref]: ../t.md";
    expect(extractLinks(body, "x/y/z")).toEqual([
      { dst: "x/t", label: "A" },
      { dst: "x/y/t", label: "B" },
    ]);
  });

  it("keeps broken links and empty labels", () => {
    expect(extractLinks("[](./missing.md) ![pic](./p.md)", "a")).toEqual([
      { dst: "missing", label: "" },
    ]);
  });

  it("handles empty and non-ASCII bodies", () => {
    expect(extractLinks("", "a")).toEqual([]);
    expect(extractLinks("Zażółć [gęślą jaźń](./polski.md)", "pl/a")).toEqual([
      { dst: "pl/polski", label: "gęślą jaźń" },
    ]);
  });
});
