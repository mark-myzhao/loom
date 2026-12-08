# 0058. A review the budget refused starts once it allows

- Status: Accepted
- Date: 2026-12-08
- Implementation: Built
- Design: [develop/pipeline.md](../design/develop/pipeline.md#review-thread)

## Context

ADR 0051 has Loom start the review of a PR a charter Thread reports, and leaves a start the charter refuses to the Shuttle's next turn. When the day's budget ran out between a build and its review, the review was refused, the Shuttle's own retry was refused too, and with no daily turn running, no turn came to start it: the PR waited with no review until the owner stepped in.

## Decision

Loom keeps each build run whose review the charter refused, over its budget or its Thread cap, in `refusedReviews` in `state.json`. On the minute tick, once today's charter spend is under the budget, it runs the review start again for each, with the same checks: the PR still open and still the build's HEAD. A build leaves the list once GitHub answers for its PR, and a refusal adds it back; one whose PR GitHub could not read stays for the next tick, so an outage at the day's rollover strands nothing. A build whose task had any Thread since, such as a review or fix-up the owner or the Shuttle started, is dropped, as that Thread took the PR up.

Starting a build only when the budget left can also pay for its review was rejected: a review's cost is not known before it runs, and an estimate would refuse builds the budget could have paid for.

## Consequences

Amends ADR 0051: a refused review no longer waits for a Shuttle turn. A new day's budget, or the owner raising it in Settings, starts the review within a minute, and a restart keeps the list. A review held by the Thread cap is retried every minute until a slot frees, and each retry reads the PR from GitHub once.
