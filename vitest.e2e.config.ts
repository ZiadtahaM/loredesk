import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/cli/e2e/**/*.e2e.test.ts"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // e2e files build the CLI (vite) themselves; run them one at a time to avoid concurrent builds.
    fileParallelism: false,
  },
});
