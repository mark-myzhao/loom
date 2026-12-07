# 0052. Code older than main merges nothing

- Status: Accepted
- Date: 2026-12-06
- Implementation: Built
- Design: [develop/pipeline.md](../design/develop/pipeline.md#running-merged-code)

## Context

Loom restarts on a new main only once no run is live (ADR 0042). With Threads running back to back, a merge can wait minutes for that restart, and meanwhile the old server merged the next approved PR under the old rules. On 2026-12-03 that set a task `done` with both its exit criteria open, minutes after a merge that would have kept it in `review` (ADR 0047).

## Decision

Before it merges, on a review's approve or on the owner's "merge #n", the server fetches `origin` and checks that `origin/main` has no commit missing from the commit it started on. If it has, the server merges nothing. An approved PR is held: the server records the review run and the head it approved in `state.json`, comments once on the task that the merge waits for the restart, and moves the task to `review`. The next server start runs the merge rule again for each held run, pinned to that head. The owner's "merge #n" is answered with a line asking them to say it again after the restart.

## Consequences

Amends ADR 0038 and ADR 0048. An approved PR can wait as long as the restart does: up to the end of the last live run, or until the owner restarts a server that cannot restart itself. A "merge #n" sent during that window costs the owner one more message. Each merge costs one more `git fetch`.
