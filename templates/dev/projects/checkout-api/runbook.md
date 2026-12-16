---
type: Runbook
title: Checkout API Runbook
description: Operational checks and incident recovery steps.
tags:
  - runbook
  - operations
---

Quick triage checklist for [Checkout API](../checkout-api.md):

1. Check `/health` and recent error spikes in [Staging Environment](../../environments/staging.md) or production logs.
2. If duplicate charge alerts fire, verify `idempotency_keys` lookups per [ADR-001: Client-Supplied Idempotency Keys](decisions/001-idempotency-keys.md).
3. Escalate unresolved payment failures to `human:lead` with a blocking task linked to the failing request id.
