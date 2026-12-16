import { describe, expect, it } from "vitest";
import { createFakeClock, systemClock } from "./clock.js";

describe("clock", () => {
  it("fake clock is controllable", () => {
    const clock = createFakeClock("2026-12-16T10:00:00Z");
    expect(clock.now()).toBe("2026-12-16T10:00:00.000Z");
    clock.advance(15 * 60_000);
    expect(clock.now()).toBe("2026-12-16T10:15:00.000Z");
    clock.set("2027-01-01T00:00:00Z");
    expect(clock.now()).toBe("2027-01-01T00:00:00.000Z");
  });

  it("rejects invalid dates", () => {
    expect(() => createFakeClock("nope")).toThrow(TypeError);
  });

  it("system clock returns ISO UTC", () => {
    expect(systemClock.now()).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });
});
