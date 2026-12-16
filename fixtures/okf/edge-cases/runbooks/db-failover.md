---
type: Runbook
title: Database Failover
description: Procedure for promoting a read replica during an outage.
tags:
  - sre
  - postgres
severity: 1
automated: false
flag_text: "true"
version_text: "1.0"
owner_meta:
  team: platform-sre
  oncall:
    - alice
    - bob
deprecated_at: null
---

Follow this runbook when the primary database stops accepting writes.

1. Review the recent [DB outage postmortem](../ops/incidents/2026/outage-db.md).
2. Check the [missing checklist](./does-not-exist.md) if available.
3. Verify decisions in [ADR-999](../decisions/2026/adr-999.md).
4. Post updates to the [status page](https://status.example.com).

```markdown
Links inside code blocks like [not-a-link](./ignored-broken.md) must be ignored.
```
