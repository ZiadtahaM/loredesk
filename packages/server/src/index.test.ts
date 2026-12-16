import { createDesk, openDatabase } from "@loredesk/core";
import { describe, expect, it } from "vitest";
import { createApp } from "./index.js";

describe("@loredesk/server", () => {
  it("exposes /api/v1/health on the Hono app", async () => {
    const storage = await openDatabase({ path: ":memory:" });
    const desk = createDesk({ storage });
    try {
      const app = createApp({ desk });
      const res = await app.request("/api/v1/health");
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, db: ":memory:" });
    } finally {
      await desk.close();
    }
  });
});
