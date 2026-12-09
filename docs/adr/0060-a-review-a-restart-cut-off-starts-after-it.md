# 0060. A review a restart cut off starts after it

- Status: Accepted
- Date: 2026-12-09
- Implementation: Built
- Design: [develop/pipeline.md](../design/develop/pipeline.md#running-merged-code)

## Context

ADR 0051 has Loom start the review of the PR a charter Thread reports when that Thread ends. A run's end first runs the merge rule, then the restart on main, then the review start. When main had moved while the Thread ran, its end was what let the restart go ahead: no run was live, so Loom fast-forwarded and exited before the review start ran, and the new server did not know of it. Twice in one afternoon the Shuttle had to start the review by hand.

## Decision

Loom keeps the ids of ended runs whose end has not yet reached the review start. A restart saves them as `reviewsDue` in `state.json` beside `restartedFor`; the next server start clears the list and runs the review start for each, with its usual checks, before it wakes the Shuttle, so the woken turn sees the review live and does not start a second one.

Starting the review before the restart was rejected: the review would run on the old code and hold the restart back for its whole length, and its approve would then be held for the restart anyway (ADR 0052).

## Consequences

Amends ADR 0051: a review is started by Loom whether or not a restart follows its Thread's end. The review starts on the new code. A start the charter refuses after the restart goes to `refusedReviews` as before (ADR 0058).
