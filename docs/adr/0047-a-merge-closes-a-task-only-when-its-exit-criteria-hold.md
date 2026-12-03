# 0047. A merge closes a task only when its exit criteria hold

- Status: Accepted
- Date: 2026-12-02
- Implementation: Built
- Design: [develop/pipeline.md](../design/develop/pipeline.md#seeing-merges)

## Context

A merged PR set its task `done` whatever the task said about being finished. On 2026-11-29 Loom set one task `done` five times: each merge closed it with exit criteria still open (criteria that needed the merged code live), the Shuttle reopened it each time, and the same merge was recorded again a minute or a restart later, once while a Thread was running on it. Nothing remembered that a merge had already been recorded on the task, so any return to `review` made it new.

## Decision

A merge, seen by hand or made by the merge rule, writes one "Merged" comment on its task. The task goes to `done` only when every exit criterion is ticked; otherwise it stays in `review` and the comment says how many are open. A PR that a comment of Loom's starting "Merged" already names is not checked or recorded again on that task, so the timeline is the record and it survives a restart.

## Consequences

The exit criteria, not the merge, say when a task ends, so a task with a criterion that needs the merged code live stays open for the Shuttle's follow-on instead of being closed and reopened. A Thread that forgets to tick a criterion leaves its merged task in `review`, where it is visible. A reopened task is not closed again by an old merge, only by a new PR or by hand.
