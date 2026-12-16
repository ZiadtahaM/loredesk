---
type: Project
title: Checkout API
description: Core payments and webhook service.
tags:
  - backend
  - payments
project:
  state: active
  owner: human:lead
  kinds:
    - epic
    - story
    - task
---

Checkout API handles payment intents, charges, and outbound merchant webhooks.

Architecture decisions and operational docs live alongside this project:

- [ADR-001: Client-Supplied Idempotency Keys](checkout-api/decisions/001-idempotency-keys.md)
- [ADR-002: Outbound Webhook Retry Policy](checkout-api/decisions/002-webhook-retries.md)
- [Checkout API Runbook](checkout-api/runbook.md)
