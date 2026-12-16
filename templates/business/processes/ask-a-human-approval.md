---
type: Process
title: Ask-a-Human Approval Flow
description: How an agent pauses work and requests a yes/no decision from a human.
tags:
  - processes
  - approval
---

Use this pattern whenever a policy (such as [Pricing and Discount Policy](../company/pricing-policy.md) or [Decision 001: Sales Discount Authority](../decisions/001-discount-authority.md)) requires human sign-off:

1. **Save working state** in task-scoped `scratch` if needed so you can resume cleanly later.
2. **Create a blocking task** assigned to `human:owner` with `blocks: <your-task-id>`, linking the relevant proposal and policy concepts in the body and stating the clear yes/no question.
3. **Park automatically:** Loredesk transitions your waiting task to `blocked`.
4. **Human decides:** `human:owner` sees the request in the Web UI (`My tasks`) or via their own agent (`loredesk tasks --mine --as human:owner`). In the Web UI, completing the task claims it automatically; via MCP/REST, `human:owner` (or their agent) must first claim the task (`task_claim` or `POST /api/v1/tasks/claim`) and then complete it with `state: "done"` and a clear `result` (for example `"Approved — proceed with 12% for 6 months"`).
5. **Resume:** Loredesk returns your waiting task to `open` and delivers a `task.unblocked` event to your `inbox`.
