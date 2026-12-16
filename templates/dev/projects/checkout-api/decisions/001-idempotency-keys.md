---
type: ADR
title: "ADR-001: Client-Supplied Idempotency Keys"
description: Require Idempotency-Key headers on all mutating charge endpoints.
tags:
  - adr
  - payments
  - reliability
---

## Context

Network retries between checkout clients and [Checkout API](../../checkout-api.md) can cause duplicate charges if `POST /charges` is not idempotent.

## Decision

Require an `Idempotency-Key` header on `POST /charges`. Persist `(key, request_hash, response_status, response_body, created_at)` in `idempotency_keys` for 24 hours. Replays with the same key and hash return the stored response; mismatched payloads return `409 Conflict`.

## Consequences

- Clients can safely retry timed-out requests.
- Outbound notifications follow the matching retry rules in [ADR-002: Outbound Webhook Retry Policy](002-webhook-retries.md).
