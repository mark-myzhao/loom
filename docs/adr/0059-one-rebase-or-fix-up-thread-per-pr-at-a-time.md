# 0059. One rebase or fix-up Thread per PR at a time

- Status: Accepted
- Date: 2026-12-09
- Implementation: Built
- Design: [develop/pipeline.md](../design/develop/pipeline.md)

## Context

Loom's conflict check (ADR 0053) and the Shuttle each start `rebase PR #n` Threads, and nothing stopped both doing so for the same PR. Three seconds apart, they did: the second Thread reached the same tree and pushed nothing, and it took the charter's second slot, so another PR's rebase was refused and waited hours.

## Decision

Loom refuses (409) a start whose purpose is `rebase PR #n` or `fix up PR #n` (or `… PR #n and PR #m`) while a live task run on the same project has such a purpose naming any of the same PRs. The refusal names the live run's id, task and purpose. It applies to every caller, the owner included: a second Thread on one PR at once is never useful, and the owner can stop the live run first.

A lock or queue per PR was rejected: the live runs already say which PRs are being worked on, and a refused start can be made again when the run ends.

## Consequences

A duplicate no longer holds a charter slot. When Loom's own rebase is the one refused, its conflict check asks the owner with the refusal as the reason, as it does for any refusal (ADR 0053). Only the purpose's leading `PR #n` list counts, so a fix-up that mentions another PR after its colon does not block that PR.
