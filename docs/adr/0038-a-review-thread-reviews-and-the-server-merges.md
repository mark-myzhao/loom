# 0038. A review Thread reviews and Loom's server merges

- Status: Accepted; amended by 0062
- Date: 2026-11-28
- Implementation: Decided
- Design: [develop/pipeline.md](../design/develop/pipeline.md)

## Context

Under the charter (ADR 0036) no person reviews or merges a routine change. GitHub does not let an account approve its own PR, and every agent acts as the owner's account. The retro of 2026-11-28 also found that Loom never sees a merge, worktrees start from a stale `main`, and parallel Threads take the same ADR number.

## Decision

A review Thread, a fresh session started with the purpose `review PR #n`, checks the PR and writes `review | approve` or `review | changes` on the timeline. Loom's server merges with `gh pr merge --squash` only when that run wrote `approve` and did not build the PR, CI is green, the PR merges cleanly, and no protected path changed; otherwise it asks the owner. No Thread merges. The server sees PRs merged by hand. Every Thread's worktree starts from a freshly fetched `origin/main`, and a new ADR takes the next number free on `main` and the open PRs. After a merge, when idle, Loom checks the new code boots, fast-forwards its checkout and restarts itself.

## Consequences

Amends ADR 0028. The pipeline cannot loosen its own limits, because the files that hold them are protected paths. A failed boot check stops the charter's starts and messages the owner; the owner keeps an automation outside Loom for a restart that fails anyway.
