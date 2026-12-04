# 0049. The merge rule waits for pending CI

- Status: Accepted
- Date: 2026-12-04
- Implementation: Built
- Design: [develop/pipeline.md](../design/develop/pipeline.md#the-merge-rule)

## Context

The merge rule (ADR 0038) read `gh pr checks` once when a review Thread ended, and any non-zero exit refused the PR with a question to the owner. That exit is non-zero for CI still running (8) and for a GitHub outage as well as for a red check. A retry of each gh call (three tries, 2 seconds apart) covered short outages only, so a review that finished before CI did, or an outage over about 4 seconds, still cost the owner a "merge #n".

## Decision

The rule reads `gh pr checks --json bucket`, which exits 0 whatever the checks say. A `fail` or `cancel` bucket refuses at once. A `pending` bucket, an empty answer (no checks reported yet) or no answer at all is read again a minute later, up to 30 times; still not green after that, the PR is refused with the reason. The server does not restart on a new main while a merge rule runs, so an approved PR waiting for CI is not dropped. The head is read as the review ends and the merge is pinned to it with `--match-head-commit`, so a commit pushed during the wait makes the merge fail and the PR is refused instead of merged unreviewed.

## Consequences

Amends ADR 0038: an approved PR with green CI merges without the owner even when the review ended first. A PR with no CI at all now waits 30 minutes before it is refused, where it was refused at once. A restart on merged code can wait up to 30 minutes behind a PR whose CI is slow. A push after the review ended, even one that only rebases, now costs the owner a "merge #n" at the new head.
