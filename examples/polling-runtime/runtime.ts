// Minimal MCP stdio polling runtime (Node >= 22.16, zero dependencies).
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";

type Rpc = { id?: number; result?: unknown; error?: { message: string } };
type Res = { isError?: boolean; content: { text: string }[] };
type Inbox = { events: { kind: string; concept_id: string }[]; next_cursor: number };
type Task = { id: string; state: string; result?: string };

const { LOREDESK_AS: actor = "agent:poller", LOREDESK_HUMAN: human = "human:patryk" } = process.env;
const { LOREDESK_CLI: cli, LOREDESK_POLL_MS: pm, LOREDESK_TIMEOUT_MS: tm } = process.env;
const args = [...(cli ? [cli] : ["-y", "loredesk"]), "mcp", "--as", actor];
const child = spawn(cli ? process.execPath : "npx", args, { stdio: ["pipe", "pipe", "inherit"] });
process.on("exit", () => child.kill());
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
let seq = 0;

// Minimal newline-delimited JSON-RPC 2.0 client over stdio.
const rpc = async (method: string, params?: unknown) => {
  const id = ++seq;
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  for (let n = await lines.next(); !n.done; n = await lines.next()) {
    const m = JSON.parse(n.value || "{}") as Rpc;
    if (m.id === id) return m.error ? Promise.reject(new Error(m.error.message)) : m.result;
  }
  throw new Error("MCP server closed stdout");
};
const call = async <T = unknown>(name: string, a: object = {}) => {
  const r = (await rpc("tools/call", { name, arguments: a })) as Res;
  if (r.isError) throw new Error(r.content[0]?.text ?? "MCP tool error");
  return JSON.parse(r.content[0]?.text ?? "{}") as T;
};
const mk = (a: object) => call<{ id: string }>("task_create", a);

// Handshake, orient, claim (or create) own task, ask a human, poll, and finish.
const clientInfo = { name: "loredesk-poller", version: "0.1.0" };
await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo });
child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
let cursor = (await call<{ inbox_cursor: number }>("orient")).inbox_cursor;
const { task } = await call<{ task: { id: string } }>("task_claim").catch(async (err) => {
  if (!String(err).includes("NOTHING_TO_CLAIM")) throw err;
  const body = "Draft the quote, then ask a human to approve the discount.";
  const c = await mk({ title: "Prepare ACME quote", body, assignee: actor });
  return call<{ task: { id: string } }>("task_claim", { id: c.id });
});
const body = "Reply by completing this task with your answer as the result.";
const ask = { title: "Approve the discount for ACME?", body, assignee: human, blocks: task.id };
console.log(`[${actor}] Asked ${human} via ${(await mk(ask)).id} (blocks ${task.id}); waiting...`);
for (const end = Number(tm) > 0 ? Date.now() + Number(tm) : 0; ; await sleep(Number(pm ?? 2000))) {
  const { events, next_cursor } = await call<Inbox>("inbox", { since: cursor });
  cursor = next_cursor;
  if (events.some((ev) => ev.kind === "task.unblocked" && ev.concept_id === task.id)) break;
  if (end > 0 && Date.now() >= end) process.exit(2);
}
const { tasks } = await call<{ tasks: Task[] }>("task_list", { blocks: task.id });
for (const t of tasks) console.log(`[${actor}] ${t.id} (${t.state}): ${t.result ?? ""}`);
const result = `Finished after human answer: ${tasks.map((t) => t.result ?? t.state).join("; ")}`;
await call("task_claim", { id: task.id });
await call("task_update", { id: task.id, state: "done", result });
console.log(`[${actor}] Done: ${task.id}`);
child.stdin.end();
child.kill();
