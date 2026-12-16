---
type: Environment
title: Staging Environment
description: Staging deployment pipeline, smoke tests, and rollback procedure.
tags:
  - environments
  - staging
---

Shared pre-production environment mirroring production schema and payment sandbox credentials:

- **Deploy trigger:** Automatic on merge to `main`, or manual workflow dispatch from a feature branch.
- **Smoke checks:** Verify `/health`, replay a test charge twice with the same `Idempotency-Key`, and check error logs.
- **Rollback:** Re-deploy the previous release tag if error rate exceeds 1%.

See [Local Development Environment](local.md) for local testing and [Checkout API Runbook](../projects/checkout-api/runbook.md) for incident triage.
