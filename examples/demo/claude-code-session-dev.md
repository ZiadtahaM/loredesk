# Claude Code Session Script: Dev Live-Question Loop

This shorter walkthrough uses the built-in **`dev`** template (`loredesk init --template dev`) to show an agent claiming a ready task and **asking a human a new blocking question live**:

- `agent:coder` claims **`tasks/t-d00003`** (*"Add idempotency_keys table migration"*).
- After reading **`projects/checkout-api/decisions/001-idempotency-keys`** (ADR-001), `agent:coder` creates a new blocking question for **`human:lead`** via `task_create`.
- Loredesk automatically parks `tasks/t-d00003` in `blocked` until `human:lead` answers, then unblocks it via `inbox`.

---

## 1. Setup

Create a fresh working directory, seed it with the `dev` template, and start Loredesk:

```bash
mkdir loredesk-dev-demo && cd loredesk-dev-demo
npx loredesk init --template dev
npx loredesk
```

The Web UI is now available at `http://localhost:4747`.

In the same demo folder, create `.mcp.json` configured for `agent:coder`:

```json
{
  "mcpServers": {
    "loredesk": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "loredesk", "mcp", "--as", "agent:coder"]
    }
  }
}
```

### Running from a local repository checkout

After running `pnpm --filter loredesk build`, replace `npx loredesk` with `node /path/to/loredesk/packages/cli/dist/bin.js` for `init` and serve, and point `.mcp.json` at the built CLI:

```json
{
  "mcpServers": {
    "loredesk": {
      "type": "stdio",
      "command": "node",
      "args": ["/path/to/loredesk/packages/cli/dist/bin.js", "mcp", "--as", "agent:coder"]
    }
  }
}
```

Open Claude Code in the demo directory.

---

## 2. Turn 1 — Agent claims its next task, reads ADR-001, and asks `human:lead`

**Prompt to Claude Code:**

> Orient yourself in Loredesk, claim your next ready task, read ADR-001 (`projects/checkout-api/decisions/001-idempotency-keys`), and before writing the migration ask `human:lead` a blocking question about whether `idempotency_keys` should also enforce a unique constraint on `(key, merchant_id)` or keep `key` globally unique. Save your `inbox_cursor` and report the question task ID.

**Expected MCP tool calls:**

1. `orient` `{}` — returns desk sections, open tasks (`tasks/t-d00003` ready, `tasks/t-d00004` waiting on `tasks/t-d00003`), and `inbox_cursor`.
2. `task_claim` `{}` — claims the next ready task: **`tasks/t-d00003`** (*"Add idempotency_keys table migration"*) and returns linked context concepts (including ADR-001).
3. `read` `{ "ids": ["projects/checkout-api/decisions/001-idempotency-keys"] }` (if not already satisfied by the `context` returned from `task_claim`) — reads ADR-001.
4. `task_create` `{ "title": "Confirm primary key scope for idempotency_keys", "body": "Per ADR-001 (`projects/checkout-api/decisions/001-idempotency-keys`), should `idempotency_keys` keep `key` globally unique or scope uniqueness to `(merchant_id, key)`?", "assignee": "human:lead", "project": "projects/checkout-api", "blocks": "tasks/t-d00003", "priority": 1 }` — creates the blocking question (e.g. `tasks/t-xxxxxx`) and automatically transitions `tasks/t-d00003` to `blocked`.

**Expected reply from Claude Code:**

> I claimed `tasks/t-d00003` (*"Add idempotency_keys table migration"*) and reviewed ADR-001. I created blocking question `tasks/t-xxxxxx` assigned to `human:lead` (`blocks: "tasks/t-d00003"`), so `tasks/t-d00003` is now `blocked` until the tech lead responds.

---

## 3. Human answers in the Web UI

1. Open `http://localhost:4747` and switch to **`human:lead`** (or verify the pending task from a terminal with `npx loredesk tasks --mine --as human:lead`).
2. In **My tasks**, open the new blocking question created by `agent:coder`.
3. Complete the task (`state: done`) with the answer:
   ```text
   Keep key globally unique with a PRIMARY KEY on key and a 24h TTL index on created_at.
   ```

Completing the blocking question automatically returns `tasks/t-d00003` to `open` and emits a `task.unblocked` event for `agent:coder`.

---

## 4. Turn 2 — Agent reads the answer, reclaims `tasks/t-d00003`, and finishes it

**Prompt to Claude Code:**

> Check your Loredesk inbox; if `human:lead` answered your question, read the answer, reclaim `tasks/t-d00003`, and finish it.

**Expected MCP tool calls:**

1. `inbox` `{ "since": <inbox_cursor from Turn 1> }` — returns `task.unblocked` for `tasks/t-d00003`.
2. `task_list` `{ "blocks": "tasks/t-d00003" }` — returns the completed question task with `human:lead`'s `result`.
3. `task_claim` `{ "id": "tasks/t-d00003" }` — reclaims `tasks/t-d00003`.
4. `task_update` `{ "id": "tasks/t-d00003", "state": "done", "result": "Added idempotency_keys migration per ADR-001 and human:lead guidance (PRIMARY KEY on key, 24h TTL index on created_at)." }` — marks `tasks/t-d00003` done (which also makes dependent `tasks/t-d00004` ready in the queue).

**Expected reply from Claude Code:**

> My inbox showed `tasks/t-d00003` was unblocked. `human:lead` answered: *"Keep key globally unique with a PRIMARY KEY on key and a 24h TTL index on created_at."* I reclaimed `tasks/t-d00003` and marked it `done` with that schema decision recorded.

---

## 5. Verification

Check the revision history and export the desk:

```bash
npx loredesk history tasks/t-d00003
npx loredesk export ./exported-dev-desk
```

You can also run `npx loredesk tasks --mine --as agent:coder` to confirm that the dependent task `tasks/t-d00004` (*"Wire idempotency middleware into POST /charges"*) is now ready to claim.
