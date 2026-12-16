import { describe, expect, it } from "vitest";
import { packageName } from "./index.js";

describe("@loredesk/ui", () => {
  it("loads the package entry point", () => {
    expect(packageName).toBe("@loredesk/ui");
  });
});
