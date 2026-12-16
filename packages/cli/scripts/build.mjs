import { chmod, cp, mkdir, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const cliDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const distDir = join(cliDir, "dist");
const migrationsSrc = resolve(cliDir, "../core/src/storage/migrations");
const migrationsDst = join(distDir, "migrations");

await rm(distDir, { recursive: true, force: true });
await mkdir(distDir, { recursive: true });

// 1. Build the thin entry point separately so process.emitWarning is patched before node:sqlite loads.
await build({
  entryPoints: [join(cliDir, "src/bin.ts")],
  outfile: join(distDir, "bin.js"),
  bundle: false,
  format: "esm",
  platform: "node",
  target: "node22",
});

// 2. Bundle CLI + server + core into dist/cli.js (migrations sit alongside it in dist/migrations/).
await build({
  entryPoints: [join(cliDir, "src/cli.ts")],
  outfile: join(distDir, "cli.js"),
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node22",
  packages: "bundle",
  banner: {
    js: 'import { createRequire as __loredeskCreateRequire } from "node:module"; const require = __loredeskCreateRequire(import.meta.url);',
  },
  external: ["node:*"],
});

await chmod(join(distDir, "bin.js"), 0o755);
await cp(migrationsSrc, migrationsDst, { recursive: true });

console.log(`Built ${join(distDir, "bin.js")} + cli.js and copied SQL migrations.`);
