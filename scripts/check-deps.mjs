#!/usr/bin/env node
// Dependency guard (golden rule 1 in AGENTS.md): Loredesk never calls an LLM.
// Fails if any workspace package other than the sleeper depends, directly or
// transitively, on a known AI SDK. The dependency graph is read from
// `pnpm list`, so production, dev and optional dependencies are all covered,
// including workspace links (a package that depends on the sleeper inherits
// the sleeper's dependencies).
//
// Usage: node scripts/check-deps.mjs

import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Workspace directory (relative to the repo root) that may depend on AI SDKs. */
export const ALLOWED_DIR = "packages/sleeper";

/** Known AI SDK package names. */
export const FORBIDDEN_PATTERNS = [
  /^@anthropic-ai\//,
  /^openai$/,
  /^ai$/,
  /^@google\/genai$/,
  /^langchain/,
  /^@langchain\//,
];

const DEP_FIELDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];

/**
 * @param {string} name
 * @returns {boolean}
 */
export function isForbidden(name) {
  return FORBIDDEN_PATTERNS.some((pattern) => pattern.test(name));
}

/**
 * Collects every dependency reachable from a `pnpm list` node.
 * @param {Record<string, any>} node
 * @param {Map<string, string[]>} found name -> path of dependency names leading to it
 * @param {string[]} path
 */
function collect(node, found, path) {
  for (const field of DEP_FIELDS) {
    const deps = node[field];
    if (!deps) continue;
    for (const [name, info] of Object.entries(deps)) {
      const nextPath = [...path, name];
      if (!found.has(name)) found.set(name, nextPath);
      collect(/** @type {Record<string, any>} */ (info), found, nextPath);
    }
  }
}

/**
 * @param {Array<Record<string, any>>} projects output of `pnpm list -r --json --depth Infinity`
 * @param {string} rootDir
 * @returns {{ checked: string[], violations: Array<{ package: string, dependency: string, path: string[] }> }}
 */
export function findViolations(projects, rootDir) {
  const checked = [];
  const violations = [];
  for (const project of projects) {
    const dir = resolve(project.path);
    if (dir === join(rootDir, ALLOWED_DIR)) continue;
    const label = dir === rootDir ? `${project.name} (workspace root)` : project.name;
    checked.push(label);
    /** @type {Map<string, string[]>} */
    const found = new Map();
    collect(project, found, []);
    // Declared dependencies that pnpm did not install are checked as well.
    const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    for (const field of DEP_FIELDS) {
      for (const name of Object.keys(manifest[field] ?? {})) {
        if (!found.has(name)) found.set(name, [name]);
      }
    }
    for (const [name, path] of found) {
      if (isForbidden(name)) violations.push({ package: label, dependency: name, path });
    }
  }
  return { checked, violations };
}

function main() {
  const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const result = spawnSync("pnpm", ["list", "-r", "--json", "--depth", "Infinity"], {
    cwd: rootDir,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) {
    console.error("check-deps: `pnpm list` failed. Run `pnpm install` first.");
    if (result.stderr) console.error(result.stderr.trim());
    process.exit(2);
  }
  const projects = JSON.parse(result.stdout);

  // Sanity check: every packages/* directory must show up in the graph.
  const listed = new Set(projects.map((p) => resolve(p.path)));
  const missing = readdirSync(join(rootDir, "packages"), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => join(rootDir, "packages", e.name))
    .filter((dir) => !listed.has(dir));
  if (missing.length > 0) {
    console.error(`check-deps: packages missing from \`pnpm list\`: ${missing.join(", ")}`);
    process.exit(2);
  }

  const { checked, violations } = findViolations(projects, rootDir);
  if (violations.length > 0) {
    console.error("check-deps: AI SDK dependencies are only allowed in packages/sleeper.\n");
    for (const v of violations) {
      console.error(`  ${v.package} -> ${v.path.join(" -> ")}`);
    }
    console.error(`\n${violations.length} violation(s).`);
    process.exit(1);
  }
  console.log(`check-deps: ok, no AI SDK dependencies in ${checked.length} package(s):`);
  for (const name of checked) console.log(`  ${name}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
