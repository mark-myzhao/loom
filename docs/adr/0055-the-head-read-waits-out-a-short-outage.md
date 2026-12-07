# 0055. The head read waits out a short outage

- Status: Accepted
- Date: 2026-12-06
- Implementation: Built
- Design: [develop/pipeline.md](../design/develop/pipeline.md#the-merge-rule)

## Context

ADR 0049 pins the merge on approve to the head read as the review ends, before the wait for CI. That read had only gh's own three tries, 2 seconds apart, so a GitHub outage of over about 4 seconds at that moment refused an approved PR, after a CI wait of up to 30 minutes, and cost the owner a "merge #n".

## Decision

A head read that fails is tried again every 10 seconds for 75 seconds, so an outage of under a minute does not refuse the PR. It does not wait 30 minutes like the CI read: the head stands for what the review saw only while the read is close to the review's end. The merge stays pinned to the head this read returns, and a read that still fails after 75 seconds refuses as before.

## Consequences

Amends ADR 0049. A commit pushed during the outage, before the read succeeds, is taken as the reviewed head; a push that lands while GitHub cannot answer a read is unlikely, and a review Thread has ended by then, so only another Thread could push it. A review whose head read fails ends up to 75 seconds later.
