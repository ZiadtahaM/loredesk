import { createDesk, openDatabase } from "@loredesk/core";
import { describe, expect, it } from "vitest";
import {
  createApp,
  isJsonContentType,
  isLoopbackHost,
  isLoopbackOrigin,
  isUnspecifiedHost,
  parseHostHeaderHostname,
  resolveAuthMode,
} from "./index.js";

describe("@loredesk/server", () => {
  it("exposes /api/v1/health with auth mode on the Hono app", async () => {
    const storage = await openDatabase({ path: ":memory:" });
    const desk = createDesk({ storage });
    try {
      const localApp = createApp({ desk });
      const localRes = await localApp.request("/api/v1/health", {
        headers: { host: "127.0.0.1" },
      });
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

  it("classifies unspecified bind hosts, Host headers, loopback Origins, and JSON content-types", () => {
    expect(isUnspecifiedHost("0.0.0.0")).toBe(true);
    expect(isUnspecifiedHost("::")).toBe(true);
    expect(isUnspecifiedHost("[::]")).toBe(true);
    expect(isUnspecifiedHost("0:0:0:0:0:0:0:0")).toBe(true);
    expect(isUnspecifiedHost("127.0.0.1")).toBe(false);
    expect(isUnspecifiedHost("192.168.1.50")).toBe(false);
    expect(isUnspecifiedHost("desk.example.com")).toBe(false);

    expect(parseHostHeaderHostname("localhost:4747")).toBe("localhost");
    expect(parseHostHeaderHostname("127.0.0.1:4747")).toBe("127.0.0.1");
    expect(parseHostHeaderHostname("[::1]:4747")).toBe("[::1]");
    expect(parseHostHeaderHostname("evil.example")).toBe("evil.example");
    expect(parseHostHeaderHostname("")).toBeNull();
    expect(parseHostHeaderHostname("localhost@evil.example")).toBeNull();
    expect(parseHostHeaderHostname("localhost, evil.example")).toBeNull();

    expect(isLoopbackOrigin("http://127.0.0.1:4747")).toBe(true);
    expect(isLoopbackOrigin("http://localhost:5173")).toBe(true);
    expect(isLoopbackOrigin("http://[::1]:4747")).toBe(true);
    expect(isLoopbackOrigin("https://evil.example")).toBe(false);
    expect(isLoopbackOrigin("http://sub.localhost:5173")).toBe(false);
    expect(isLoopbackOrigin("null")).toBe(false);
    expect(isLoopbackOrigin("")).toBe(false);

    expect(isJsonContentType("application/json")).toBe(true);
    expect(isJsonContentType("application/json; charset=utf-8")).toBe(true);
    expect(isJsonContentType("application/merge-patch+json")).toBe(true);
    expect(isJsonContentType("text/plain")).toBe(false);
    expect(isJsonContentType("application/x-www-form-urlencoded")).toBe(false);
    expect(isJsonContentType(null)).toBe(false);
  });
});
