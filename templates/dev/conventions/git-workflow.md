---
type: Convention
title: Git Workflow and PR Checklist
description: Branch naming, task references, and review rules.
tags:
  - conventions
  - git
---

How branches, pull requests, and Loredesk tasks stay in sync:

1. Claim a leaf `task` with `task_claim(kind: "task")` so agents never claim whole epics or unready tasks.
2. Name branches `feat/<slug>` or `fix/<slug>` and record the branch and PR in `task.refs` via `task_update(refs_add: ...)`.
3. Mention the task id (for example `tasks/t-d00004`) in the PR description.
4. Run tests and linter per [Coding Standards](coding-standards.md) before requesting review.

See [GitHub Webhook Recipe](github-webhook-recipe.md) for how PR merges can close linked tasks automatically.
