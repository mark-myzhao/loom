# 0044. Loom wakes the Shuttle after it restarts on merged code

- Status: Accepted
- Date: 2026-11-29
- Implementation: Built
- Design: [develop/pipeline.md](../design/develop/pipeline.md#running-merged-code)

## Context

Loom restarts on merged code only once no run is live ([ADR 0042](0042-loom-follows-origin-main-not-the-merges-it-sees.md), [ADR 0043](0043-loom-exits-to-restart-only-under-launchd.md)), and the Shuttle's turn woken by the review Thread is itself a live run, so the restart comes after that turn. Nothing told the Shuttle when the restart had happened. Follow-on Threads that should run on the merged code either started too early, on the old code, or waited for the owner to write a message whose only purpose was to wake the Shuttle.

## Decision

Before it exits to restart, Loom records the task its merge named (`restartedFor` in `state.json`, `T-000` for a main moved outside any task). The next server start clears it and wakes the Shuttle, as a Thread's end does ([ADR 0032](0032-a-thread-that-ends-wakes-the-shuttle.md)), with the short commit it now runs. In that turn the merged task counts as one whose Thread ended, so the Shuttle may start a follow-on the owner approved to come after it, and that Thread runs on the merged code. The Shuttle's prompt tells it to start such a follow-on then, not in the turn before the restart.

## Consequences

Every supervised restart costs one Shuttle turn, including one after the owner's own merge on GitHub. The record is cleared before the wake, so a crash during it loses the wake rather than repeating it. The server does not refuse a follow-on started in the turn before the restart; only the prompt holds the Shuttle back, so an early start still runs on the old code.
