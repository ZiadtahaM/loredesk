import preact from "@preact/preset-vite";
import { defineConfig } from "vite";

const apiTarget = process.env.LOREDESK_DEV_API ?? "http://127.0.0.1:4747";

export default defineConfig({
  plugins: [preact()],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: apiTarget,
        changeOrigin: true,
      },
      "/mcp": {
        target: apiTarget,
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: false,
  },
});
