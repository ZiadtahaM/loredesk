---
type: Guide
title: GitHub Webhook Recipe
description: Design note for closing tasks automatically when linked PRs merge.
tags:
  - conventions
  - github
  - webhooks
---

Pattern for keeping Loredesk tasks synced with GitHub pull requests:

- When a coding agent opens a PR, it attaches `{ type: "pr", url: "...", name: "#42" }` to the task's `refs` and cites `tasks/t-xxxxxx` in the PR body (see [Git Workflow and PR Checklist](git-workflow.md)).
- A lightweight GitHub webhook receiver listens for `pull_request` (`action: "closed"`, `merged: true`), finds the matching task in [Checkout API](../projects/checkout-api.md), claims the task, and then marks it `done` with the merge commit SHA as `result`.
- Completing that task automatically flips any dependent downstream tasks to `ready` in the queue.

> **Note (v0.2 roadmap):** Outbound webhooks and the first-party GitHub webhook recipe arrive in Loredesk v0.2. In v0.1, track branch and PR links in `task.refs` and close tasks by claiming them and then setting `state: "done"` via MCP `task_update` or REST `PATCH /api/v1/tasks/{id}`.
