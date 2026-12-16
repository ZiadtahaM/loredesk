---
type: Convention
title: Coding Standards
description: TypeScript, testing, and error-handling conventions for coding agents.
tags:
  - conventions
  - typescript
---

Rules every contributor and coding agent follows before opening a pull request:

- Keep TypeScript `strict` enabled; avoid `any` and prefer explicit return types on public functions.
- Every bug fix or feature adds a deterministic unit or integration test with an injected clock where time matters.
- Return structured domain errors rather than raw stack traces from HTTP handlers.
- Keep commits small and link them back to the active Loredesk task id (see [Git Workflow and PR Checklist](git-workflow.md)).
