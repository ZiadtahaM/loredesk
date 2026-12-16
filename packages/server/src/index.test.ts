import { describe, expect, it } from "vitest";
import { packageName } from "./index.js";

describe("@loredesk/server", () => {
  it("loads the package entry point", () => {
    expect(packageName).toBe("@loredesk/server");
  });
});
