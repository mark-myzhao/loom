# 0051. Wake the Shuttle only when a Thread's end needs it

- Status: Accepted; amended by 0058
- Date: 2026-12-04
- Implementation: Built
- Design: [threads/dispatch.md](../design/threads/dispatch.md), [shuttle/context.md](../design/shuttle/context.md) (R7), [develop/charter.md](../design/develop/charter.md)

## Context

Under ADR 0032 every Thread that ended woke the Shuttle. On the first full charter day the Shuttle got 29 woken turns in three hours, about $4.3, each resuming one growing conversation (cache reads rose from 162k to 505k tokens a turn). Most of them did one mechanical step: start the review of a PR a build or fix-up Thread had just opened, or say that an approved PR had not merged yet. None of them counted against the charter's `dailyUsd`, which summed only charter Threads. The owner asked to be looped in only for high-risk, critical decisions.

## Decision

A Thread's end wakes the Shuttle at once only when it needs it: the run failed or was stopped, its task got a question since the run started (the Thread's, or Loom's on a refused merge or a failed restart), a review verdict of `changes` (or any verdict on a project the merge rule does not cover), or a follow-on the owner approved waits on its task. An `approve` on Loom's own project is left to the merge rule: its refusal asks, which wakes the Shuttle, and its merge restarts Loom, which wakes it (ADR 0044). Any other end waits until no Thread is live and no merge rule is running, and then all the waiting ends share one turn. The retro's daily turn and a restart wake it as before.

On the charter's project, a Thread that is not a review and ends with its report naming exactly one PR, and with no question, gets its review from Loom: the server starts `review PR #n` on the task as a charter run, under the same budget and cap, without a Shuttle turn. The PR must be the Thread's own: open, with its head on the Thread's branch, or, for a fix-up, the PR its purpose names. A report that only mentions another task's PR then starts no review that could merge that PR under this task. A start the charter refuses is kept and started once the budget allows ([ADR 0058](0058-a-review-the-budget-refused-starts-once-it-allows.md)).

The charter's budget counts the Shuttle's woken turns: today's usage of every Shuttle turn with no words from the owner after its `---`. They go into the same sum Settings shows as today's charter spend (ADR 0050), so Settings never shows less than the server refuses on.

## Consequences

Amends ADR 0032 (which ends wake the Shuttle) and ADR 0036 (what the budget counts, and Loom, not only the Shuttle, starts a charter review). On the day of the retro the 29 woken turns would have been about 10: four restarts, four refused merges and two `changes` verdicts, plus one turn when all was quiet. A report of a Thread that needs nothing waits until the other Threads end, so a long-running Thread delays it. A woken turn can now use up the day's budget and stop the charter's starts.
