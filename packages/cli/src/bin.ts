#!/usr/bin/env node

// Suppress Node's ExperimentalWarning for node:sqlite in the CLI entry point only (AGENTS.md).
// Installed before dynamically importing ./cli.js so node:sqlite never fires a warning on Node 22.
const originalEmitWarning = process.emitWarning.bind(process);
process.emitWarning = ((warning: string | Error, ...args: unknown[]) => {
  const message = typeof warning === "string" ? warning : warning.message;
  const firstArg = args[0];
  const type =
    typeof firstArg === "string"
      ? firstArg
      : typeof firstArg === "object" && firstArg !== null && "type" in firstArg
        ? String((firstArg as { type?: unknown }).type)
        : undefined;
  const isExperimental =
    type === "ExperimentalWarning" ||
    (warning instanceof Error && warning.name === "ExperimentalWarning");
  if (isExperimental && /sqlite/i.test(message)) {
    return;
  }
  return (originalEmitWarning as (...a: unknown[]) => void)(warning, ...args);
}) as typeof process.emitWarning;

const { runCli } = await import("./cli.js");
const code = await runCli(process.argv.slice(2));
if (code !== 0) {
  process.exitCode = code;
}
