# 0053. Loom rebases a charter PR that main left conflicting

- Status: Accepted
- Date: 2026-12-06
- Implementation: Built
- Design: [develop/pipeline.md](../design/develop/pipeline.md)

## Context

Loom read a PR's `mergeable` only as it was about to merge it. When one PR merged, other open PRs that touched the same files began to conflict, and nothing noticed until the owner did: on 2026-12-04 one PR conflicted after two merges in ten minutes, and the owner pointed it out both times before rebase Threads ran.

## Decision

The once-a-minute check of each `review` task's PRs (Seeing merges) also reads `mergeable`. On the charter's project, when a PR the latest Thread report names is open on `main` and `CONFLICTING`, Loom starts `rebase PR #n` on the task as a charter run, under the charter's budget and cap, with no Shuttle turn and no word from the owner. When the charter refuses the start, or the latest report is that same PR's rebase (so it would loop), Loom asks the owner on the task instead. Only one question is asked per report.

## Consequences

A conflict is caught within about a minute of GitHub computing it, while the PR waits in review. A PR whose task is in progress is not checked, so a Thread still working on it is not raced. Each conflict costs one rebase Thread, which then gets its review as any fix-up does (ADR 0051). Off the charter's project nothing changes.
