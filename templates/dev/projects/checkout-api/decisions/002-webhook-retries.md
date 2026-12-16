---
type: ADR
title: "ADR-002: Outbound Webhook Retry Policy"
description: Exponential backoff and dead-letter queue for payment webhooks.
tags:
  - adr
  - webhooks
  - reliability
---

## Context

Merchant endpoints occasionally time out or return 5xx responses when [Checkout API](../../checkout-api.md) delivers payment events.

## Decision

Retry failed webhook deliveries with exponential backoff (1m, 5m, 30m, 2h, 12h) and move deliveries to a dead-letter table after 5 attempts. Include a stable event id so receivers can deduplicate just like [ADR-001: Client-Supplied Idempotency Keys](001-idempotency-keys.md).

## Consequences

- Transient merchant outages no longer drop billing events.
- Operators can inspect and replay dead-lettered deliveries from the runbook.
