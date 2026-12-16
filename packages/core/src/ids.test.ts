import { describe, expect, it } from "vitest";
import { LoredeskError } from "./errors.js";
import {
  formatChangeId,
  generateTaskId,
  isValidConceptId,
  parseActorId,
  parseChangeId,
  projectId,
  validateConceptId,
} from "./ids.js";

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    return error instanceof LoredeskError ? error.code : "OTHER";
  }
  return undefined;
}

describe("concept ids", () => {
  it.each(["company/pricing", "customers/acme", "a", "tasks/t-8k2fqa", "x_y/z-1/0"])(
    "accepts %s",
    (id) => {
      expect(codeOf(() => validateConceptId(id))).toBeUndefined();
    },
  );

  it.each([
    "",
    "Company/pricing",
    "company/pricing.md",
    "/company",
    "company/",
    "company//pricing",
    "-company",
    "company/-x",
    "ąę",
    "a b",
    "a".repeat(201),
  ])("rejects %j as INVALID_ID", (id) => {
    expect(codeOf(() => validateConceptId(id))).toBe("INVALID_ID");
  });

  it.each(["index", "log", "company/index", "index/pricing", "a/log/b"])(
    "rejects %s as RESERVED_ID",
    (id) => {
      expect(codeOf(() => validateConceptId(id))).toBe("RESERVED_ID");
    },
  );

  it("allows segments that only contain reserved words", () => {
    expect(isValidConceptId("indexes/logbook")).toBe(true);
    expect(isValidConceptId("a".repeat(200))).toBe(true);
  });
});

describe("actor ids", () => {
  it("parses agent and human ids", () => {
    expect(parseActorId("agent:sales")).toEqual({
      id: "agent:sales",
      kind: "agent",
      slug: "sales",
    });
    expect(parseActorId("human:patryk").kind).toBe("human");
  });

  it.each(["sales", "bot:x", "agent:", "agent:Sales", ":x", "human:a b"])("rejects %s", (id) => {
    expect(codeOf(() => parseActorId(id))).toBe("INVALID_ID");
  });
});

describe("change, project and task ids", () => {
  it("formats and parses change ids", () => {
    expect(formatChangeId(193)).toBe("c-193");
    expect(parseChangeId("c-193")).toBe(193);
    expect(parseChangeId("c-0193")).toBe(193);
    expect(parseChangeId("c-0")).toBeUndefined();
    expect(parseChangeId("193")).toBeUndefined();
  });

  it("builds project ids from slugs", () => {
    expect(projectId("acme-q1-deal")).toBe("projects/acme-q1-deal");
    expect(codeOf(() => projectId("Acme"))).toBe("INVALID_ID");
    expect(codeOf(() => projectId("index"))).toBe("RESERVED_ID");
  });

  it("generates valid task ids", () => {
    for (let i = 0; i < 200; i++) {
      const id = generateTaskId();
      expect(id).toMatch(/^tasks\/t-[a-z2-7]{6}$/);
      expect(isValidConceptId(id)).toBe(true);
    }
    expect(generateTaskId(() => new Uint8Array([0, 1, 2, 31, 32, 255]))).toBe("tasks/t-abc7a7");
  });
});
