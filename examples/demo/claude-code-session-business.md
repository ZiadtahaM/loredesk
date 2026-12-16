# Claude Code Session Script: Business Approval Loop

This walkthrough uses the built-in **`business`** template (`loredesk init --template business`) to show the agent–human handoff loop in Claude Code:

- `agent:sales` already has a blocked task: **`tasks/t-b00002`** (*"Send finalized Q1 quote to ACME"*).
- It is waiting on **`tasks/t-b00003`** (*"Approve 12% discount for ACME Q1 quote"*), assigned to **`human:owner`** with `blocks: "tasks/t-b00002"`.
- Once `human:owner` completes `tasks/t-b00003` with a decision, Loredesk unblocks `tasks/t-b00002` and delivers a `task.unblocked` event to `agent:sales`'s inbox so the agent can finish the quote.

---

## 1. Setup

Create a fresh working directory, seed it with the `business` template, and start the Loredesk server (with `--agent-writes draft`, the recommended flag for this template):

```bash
mkdir loredesk-business-demo && cd loredesk-business-demo
npx loredesk init --template business
npx loredesk --agent-writes draft
```

Leave that server running — the Web UI is available at `http://localhost:4747`.

In the same demo folder, create `.mcp.json` based on [`examples/claude-code/.mcp.json`](../claude-code/.mcp.json), changing the actor to `agent:sales`:

```json
{
  "mcpServers": {
    "loredesk": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "loredesk", "mcp", "--as", "agent:sales"]
    }
  }
}
```

### Running from a local repository checkout

If you are running from a local Loredesk checkout instead of `npx`, build the CLI first (`pnpm --filter loredesk build`) and invoke `packages/cli/dist/bin.js` with `node`:

```bash
mkdir /tmp/loredesk-business-demo && cd /tmp/loredesk-business-demo
node /path/to/loredesk/packages/cli/dist/bin.js init --template business
node /path/to/loredesk/packages/cli/dist/bin.js --agent-writes draft
```

Use this `.mcp.json` in `/tmp/loredesk-business-demo`:

```json
{
  "mcpServers": {
    "loredesk": {
      "type": "stdio",
      "command": "node",
      "args": ["/path/to/loredesk/packages/cli/dist/bin.js", "mcp", "--as", "agent:sales"]
    }
  }
}
```

Open Claude Code in the demo directory so it loads `.mcp.json`.

---

## 2. Turn 1 — Agent checks its desk and sees it is waiting on the owner

**Prompt to Claude Code:**

> Orient yourself in Loredesk, find your blocked task `tasks/t-b00002`, check what is blocking it with `task_list`, and report whether you are still waiting on `human:owner`. Remember your `inbox_cursor` for later.

**Expected MCP tool calls:**

1. `orient` `{}` — returns the desk sections, `my_open_tasks` (empty while `tasks/t-b00002` is blocked), and `inbox_cursor`.
2. `task_list` `{ "assignee": "agent:sales" }` (or `read` `{ "ids": ["tasks/t-b00002"] }`) — confirms `tasks/t-b00002` (*"Send finalized Q1 quote to ACME"*) is in state `blocked`.
3. `task_list` `{ "blocks": "tasks/t-b00002" }` — returns `tasks/t-b00003` (*"Approve 12% discount for ACME Q1 quote"*), `state: "open"`, `assignee: "human:owner"`.

**Expected reply from Claude Code:**

> I checked Loredesk as `agent:sales` (saving `inbox_cursor`). My task `tasks/t-b00002` (*"Send finalized Q1 quote to ACME"*) is currently `blocked` waiting on `tasks/t-b00003` (*"Approve 12% discount for ACME Q1 quote"*), which is still `open` and assigned to `human:owner`. I am waiting for the owner's decision before proceeding.

---

## 3. Human answers the approval question

### Option A — Web UI (recommended)

1. Open `http://localhost:4747` in your browser and make sure you are viewing tasks for **`human:owner`** (switch actor in the header if needed).
2. Go to **My tasks** and open **`tasks/t-b00003`** (*"Approve 12% discount for ACME Q1 quote"*).
3. Complete the task (`state: done`) with the result:
   ```text
   Approved - proceed with 12% for 6 months
   ```

### Option B — Inspect from the terminal

You can inspect the pending question from a second terminal in the demo directory using the CLI:

```bash
npx loredesk tasks --mine --as human:owner
```

*(Repo checkout variant: `node /path/to/loredesk/packages/cli/dist/bin.js tasks --mine --as human:owner`.)*

The CLI lists `tasks/t-b00003` as an open task for `human:owner`. Because the CLI does not have a task-completion subcommand, complete the task in the Web UI (Option A) — or complete it over MCP as `human:owner` (`task_claim` + `task_update`), which is what [`run-loop.ts`](run-loop.ts) automates.

---

## 4. Turn 2 — Agent picks up the answer and finishes its task

**Prompt to Claude Code:**

> Check your Loredesk inbox; if the owner answered, read the answer, resume your task and finish it.

**Expected MCP tool calls:**

1. `inbox` `{ "since": <inbox_cursor from Turn 1> }` — returns a `task.unblocked` event for `tasks/t-b00002` (along with `task.done` on `tasks/t-b00003`).
2. `task_list` `{ "blocks": "tasks/t-b00002" }` — returns `tasks/t-b00003` with `state: "done"` and `result: "Approved - proceed with 12% for 6 months"`.
3. `task_claim` `{ "id": "tasks/t-b00002" }` — claims the unblocked task and returns its linked context (`clients/acme-quote-q1`, `clients/acme`).
4. `task_update` `{ "id": "tasks/t-b00002", "state": "done", "result": "Sent finalized Q1 quote to ACME with approved 12% discount for 6 months (per human:owner: Approved - proceed with 12% for 6 months)." }`

**Expected reply from Claude Code:**

> My inbox had a `task.unblocked` event for `tasks/t-b00002`. `human:owner` completed `tasks/t-b00003` with `"Approved - proceed with 12% for 6 months"`. I claimed `tasks/t-b00002`, finalized the ACME Q1 quote accordingly, and marked `tasks/t-b00002` as `done`.

---

## 5. Verification

Inspect the full versioned audit trail of `tasks/t-b00002` and export a clean OKF Markdown bundle:

```bash
npx loredesk history tasks/t-b00002
npx loredesk export ./exported-business-desk
```

*(Repo checkout variant: replace `npx loredesk` with `node /path/to/loredesk/packages/cli/dist/bin.js`.)*

`history tasks/t-b00002` shows every state transition (initial import -> unblocked -> claimed -> done) with change IDs and actors, and `./exported-business-desk` contains the full OKF bundle including `index.md` and `log.md`.
