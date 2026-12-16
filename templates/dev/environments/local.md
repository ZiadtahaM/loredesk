---
type: Environment
title: Local Development Environment
description: Ports, test database setup, and daily commands.
tags:
  - environments
  - local
---

Baseline setup for running services and tests locally:

- **API server:** `http://127.0.0.1:3000`
- **Database:** Local SQLite or ephemeral test container reset before integration runs.
- **Verification:** Run unit tests, typecheck, and lint before pushing (see [Coding Standards](../conventions/coding-standards.md)).

When a branch is green locally, deploy to [Staging Environment](staging.md) for end-to-end verification.
