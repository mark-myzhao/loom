# 0063. A re-review blocks only on changes since the approve

- Status: Accepted
- Date: 2026-12-13
- Implementation: Built
- Design: [develop/pipeline.md](../design/develop/pipeline.md)

## Context

A PR that waits on the owner's `merge #n` while `main` moves is rebased (ADR 0053) and reviewed again. The review brief gave origin/main as the only fixed point, so each re-review judged the whole PR afresh. One such review of a PR approved twice asked for changes, and none of its findings came from the rebase. A fix-up and a fourth review followed, spending more on code already approved than the rebase itself cost.

## Decision

A review Thread's verdict event starts `PR #n at <head sha>.`, the head it reviewed. When a review of PR #n starts and the task's timeline holds an approve whose body names `PR #n at <sha>`, the brief names the latest such approve and its head. The review blocks only on what changed since that head, read with `git range-diff origin/main..<sha> origin/main..HEAD`, and lists points about code that approve already saw as non-blocking.

Reading the head from Loom's own refusal question ("merges it at <sha>") was rejected: that head is read after the merge rule's wait, so a push during it would be named as approved without a review. A later `changes` verdict does not clear the approve: it judged the same code the approve did.

## Consequences

Approves written before this ADR name no head, so the first review of such a PR after it is still a full one. The reviewer's own report of its head is trusted, as its verdict already is; the merge rule still pins the merge to the head read as the review ends (ADR 0055).
