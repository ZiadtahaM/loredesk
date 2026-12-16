---
type: Policy
title: Agent Access Boundaries
description: Privacy rules for which agents should see sensitive folders.
tags:
  - preferences
  - privacy
  - acl
---

Intended access boundaries for personal agents:

- `human:owner` — full read and write access to all folders.
- `agent:assistant` — read/write across household planning, with `--agent-writes draft` so edits wait for review.
- `agent:shopping` — should only read `preferences/`, `home/`, and `family/routines`, and must **not** see `finance/` or `health/`.

> **Note (v0.2 roadmap):** Enforced path-prefix ACL (`acl(actor, prefix, access)` hiding `finance/` and `health/` from `agent:shopping` with `NOT_FOUND`) arrives in Loredesk v0.2. In v0.1, all actors on the same desk share read visibility — start Loredesk with `--agent-writes draft` to review agent edits, or keep highly sensitive notes in a separate database until v0.2 ACL ships.

See [Shopping Preferences](shopping.md) for what `agent:shopping` needs.
