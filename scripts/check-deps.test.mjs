import { describe, expect, it } from "vitest";
import { isForbidden } from "./check-deps.mjs";

describe("dependency guard", () => {
  it.each([
    "openai",
    "ai",
    "@google/genai",
    "@anthropic-ai/sdk",
    "@anthropic-ai/claude-agent-sdk",
    "langchain",
    "langchain-core",
    "@langchain/core",
    "@langchain/openai",
  ])("flags %s", (name) => {
    expect(isForbidden(name)).toBe(true);
  });

  it.each(["hono", "zod", "diff", "yaml", "airtable", "openai-fake", "@google/genai-x", "biome"])(
    "allows %s",
    (name) => {
      expect(isForbidden(name)).toBe(false);
    },
  );
});
