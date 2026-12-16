---
type: Decision
title: "Decision 001: Sales Discount Authority"
description: Agents may quote up to 10% off; higher discounts require owner approval.
tags:
  - decisions
  - pricing
  - sales
---

## Context

`agent:sales` drafts proposals quickly, but unchecked discounts erode retainer margin.

## Decision

Standard discounts up to 10% are pre-approved under [Pricing and Discount Policy](../company/pricing-policy.md). Any discount above 10% must pause for an explicit yes/no approval from `human:owner` via [Ask-a-Human Approval Flow](../processes/ask-a-human-approval.md).
