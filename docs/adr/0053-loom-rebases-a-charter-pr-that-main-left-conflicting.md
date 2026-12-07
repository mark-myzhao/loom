# 0053. Loom rebases a charter PR that main left conflicting

- Status: Accepted
- Date: 2026-12-06
- Implementation: Built
- Design: [develop/pipeline.md](../design/develop/pipeline.md)

## Context

Loom read a PR's `mergeable` only as it was about to merge it. When one PR merged, other open PRs that touched the same files began to conflict, and nothing noticed until the owner did: on 2026-12-04 one PR conflicted after two merges in ten minutes, and the owner pointed it out both times before rebase Threads ran.

## Decision

The once-a-minute check of each `review` task's PRs (Seeing merges) also reads `mergeable` and the PR's last commit time. On the charter's project, when PRs the latest Thread report names are open on `main` and `CONFLICTING`, Loom starts one `rebase PR #n and PR #m` Thread on the task as a charter run, under the charter's budget and cap, with no Shuttle turn and no word from the owner. A question already on the task, such as one waiting for the owner's `merge #n`, does not stop it.

Loom asks the owner on the task instead when the charter refuses the start, and for a PR whose last commit is older than the start of its last rebase Thread: that rebase pushed nothing, so another would loop. The commit time is used rather than the order of reports, since Loom reviews every rebase and the review's report comes last. A PR its rebase did push, which a later merge left conflicting again, is rebased again. Each report gets these questions once.

## Consequences

A conflict is caught within about a minute of GitHub computing it, while the PR waits in review. A PR whose task is in progress is not checked, so a Thread still working on it is not raced. Each conflict costs one rebase Thread, which then gets its review as any fix-up does (ADR 0051). Off the charter's project nothing changes.
