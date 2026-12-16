import { createDesk, openDatabase } from "@loredesk/core";
import { describe, expect, it } from "vitest";
import { createApp, isLoopbackHost, resolveAuthMode } from "./index.js";

describe("@loredesk/server", () => {
  it("exposes /api/v1/health with auth mode on the Hono app", async () => {
    const storage = await openDatabase({ path: ":memory:" });
    const desk = createDesk({ storage });
    try {
      const localApp = createApp({ desk });
      const localRes = await localApp.request("/api/v1/health");
      expect(localRes.status).toBe(200);
      expect(await localRes.json()).toEqual({ ok: true, db: ":memory:", auth: "local" });

      const tokenApp = createApp({ desk, authMode: "token" });
      const tokenRes = await tokenApp.request("/api/v1/health");
      expect(tokenRes.status).toBe(200);
      expect(await tokenRes.json()).toEqual({ ok: true, db: ":memory:", auth: "token" });
    } finally {
      await desk.close();
    }
  });

  it("classifies loopback vs non-loopback hosts and resolves auth mode safely", () => {
    expect(isLoopbackHost("127.0.0.1")).toBe(true);
    expect(isLoopbackHost("127.0.1.1")).toBe(true);
    expect(isLoopbackHost("localhost")).toBe(true);
    expect(isLoopbackHost("LOCALHOST")).toBe(true);
    expect(isLoopbackHost("::1")).toBe(true);
    expect(isLoopbackHost("[::1]")).toBe(true);
    expect(isLoopbackHost("::ffff:127.0.0.1")).toBe(true);

    expect(isLoopbackHost("0.0.0.0")).toBe(false);
    expect(isLoopbackHost("::")).toBe(false);
    expect(isLoopbackHost("[::]")).toBe(false);
    expect(isLoopbackHost("192.168.1.50")).toBe(false);
    expect(isLoopbackHost("10.0.0.5")).toBe(false);
    expect(isLoopbackHost("desk.example.com")).toBe(false);

    expect(resolveAuthMode({ host: "127.0.0.1" })).toBe("local");
    expect(resolveAuthMode({ host: "::1" })).toBe("local");
    expect(resolveAuthMode({ host: "localhost" })).toBe("local");
    expect(resolveAuthMode({ host: "127.0.0.1", requireToken: true })).toBe("token");
    expect(resolveAuthMode({ host: "0.0.0.0" })).toBe("token");
    expect(resolveAuthMode({ host: "192.168.1.50" })).toBe("token");
    expect(resolveAuthMode({ host: "0.0.0.0", authMode: "local" })).toBe("token");
  });
});
