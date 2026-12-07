# 0054. Loom hands each Thread its ADR number

- Status: Accepted
- Date: 2026-12-07
- Implementation: Built
- Design: [develop/pipeline.md](../design/develop/pipeline.md)

## Context

A Thread took the next ADR number free on `main` and the open PRs. Two Threads started three minutes apart on 2026-12-04 both took 0050: neither had opened its PR when the other picked, so the rule could not see the clash, and one PR was renumbered in a fix-up.

## Decision

When it starts a Thread in a repository whose `origin/HEAD` has `docs/adr/NNNN-*` files, Loom picks the lowest number not on `origin/HEAD`, not added by an open PR (`gh pr list --json files`), and not held by a live Thread. The brief tells the Thread to use it, and Loom holds it for that run while it is live. The Thread falls back to the old rule only if `main` or an open PR has taken the number by the time it opens its PR.

Starting a Thread is synchronous in the server, so two starts cannot pick the same number. The hold lives in memory: a restart ends every live run anyway.

## Consequences

Threads started together get different numbers, which a server test checks. A Thread that ends without using its number frees it, so most Threads, which add no ADR, leave no gap. One that wrote its ADR but has not opened a PR, and is resumed later, no longer holds its number, so it relies on the fallback check. Each Thread start in such a repository costs one `gh pr list` call.
