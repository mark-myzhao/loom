# 0042. Loom follows origin/main, not the merges it sees

- Status: Accepted; amended by 0043
- Date: 2026-11-28
- Implementation: Built
- Design: [develop/pipeline.md](../design/develop/pipeline.md#running-merged-code)

## Context

Loom restarted on new code only after a merge it saw: its own merge under the rule, or a task in `review` whose Thread report named a PR the owner then merged. On 2026-11-28 the owner merged three PRs by hand whose Threads the sandbox had stopped before they wrote a report, so their tasks stayed `in-progress`, no merge was seen, and Loom ran the old code until the owner pulled. Protected-path PRs are always the owner's to merge, and a Thread that fails to report is not rare, so tracking merges through tasks will keep missing some.

## Decision

The minute tick runs `git fetch origin` and restarts Loom whenever its checkout is behind `origin/main`, however main moved, through the same boot check, fast-forward and exit. A merge Loom sees still triggers the check at once, and names the task to ask when the new main cannot run; a main moved outside any task asks on the project itself, `T-000`, which the board then shows. A main that cannot run is asked about once and not retried until main moves again, even for a merge that names a task. When a later main boots, Loom settles its open question, on `T-000` and on the task its merge named, with a comment of its own before it restarts: a question Loom asked is answered by the owner's note or by Loom's later comment, so a problem that went away takes none of the owner's attention.

## Consequences

Loom runs whatever is on `origin/main`, including a push to `main` that no PR made. A checkout that is not on `main`, such as a development server on a branch, is told once per new main that it cannot follow it. The fetch runs every minute, asynchronously and limited to 60 seconds, so a slow network does not stall the server.
