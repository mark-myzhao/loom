# Architecture decision records

One file per decision, numbered in the order they were made. The design itself is in [`../design`](../design/README.md); these say what was chosen and why.

| # | Decision | Status | Implementation |
| --- | --- | --- | --- |
| [0001](0001-record-design-decisions.md) | Record design decisions as ADRs | Accepted | Built |
| [0002](0002-shuttle-sessions-are-disposable.md) | A Shuttle session is disposable | Accepted; amended by 0014 | Built |
| [0003](0003-code-writes-the-hand-over.md) | Code writes the hand-over, not the model | Accepted | Built |
| [0004](0004-no-keep-warm-pings.md) | Let the prompt cache expire | Accepted | Decided |
| [0005](0005-threads-start-from-an-index.md) | A Thread starts from an index, and documents stay small | Accepted; amended by 0016 and 0023 | Built |
| [0006](0006-board-derived-from-files.md) | The board is derived from files, and a finished Thread does not wake the Shuttle | Accepted; amended by 0013, 0015, 0017 and 0020 | Built |
| [0007](0007-notes-reach-a-running-thread.md) | One note endpoint, addressed by task, reaches a running Thread | Accepted; amended by 0012 and 0017 | Built |
| [0008](0008-shuttle-may-send-notes.md) | The Shuttle may send notes on its own judgement | Accepted; amended by 0012 | Built |
| [0009](0009-five-words.md) | Five words and two marks | Accepted; amended by 0017 and 0019 | Built |
| [0010](0010-usage-from-session-totals.md) | Usage is recorded per session start, from the transcript's running totals | Accepted; amended by 0033 | Built |
| [0011](0011-shuttle-permissions-allow-list.md) | The Shuttle's permissions are an allow-list | Accepted; amended by 0015, 0026 and 0031 | Built |
| [0012](0012-server-sets-note-author.md) | The server sets a note's author, and only the owner's note starts a session | Accepted | Built |
| [0013](0013-broken-is-derived.md) | Broken is derived from the run, and blocked keeps its meaning | Accepted; amended by 0020 | Built |
| [0014](0014-first-version-scope.md) | Scope of the first version | Accepted; amended by 0017 | Decided |
| [0015](0015-only-the-owner-starts-a-thread.md) | Only the owner starts a Thread | Superseded by 0027 | Built |
| [0016](0016-one-graph-derived-from-files.md) | One graph, derived from files | Accepted | Partly built |
| [0017](0017-several-threads-weave-a-task.md) | Several Threads may weave one task | Accepted | Partly built |
| [0018](0018-a-project-is-a-task.md) | A project is a task, and sources and repos are artifacts | Accepted | Partly built |
| [0019](0019-shuttle-page-and-live-graph.md) | The Shuttle has its own page, a new mark, and the dashboard draws the graph | Accepted | Built |
| [0020](0020-task-status-and-derived-blocked.md) | Five task statuses, and blocked is assigned with a comment or derived | Accepted; amended by 0021 | Built |
| [0021](0021-cancelled-task-status.md) | A sixth task status, cancelled | Accepted | Built |
| [0022](0022-local-action-telemetry.md) | Owner and agent actions are logged locally, outside the snapshot history | Accepted | Built |
| [0023](0023-markdown-is-the-source.md) | Markdown is the source; HTML is only a visual a markdown document links | Accepted; amended by 0024 | Built |
| [0024](0024-layout-markers.md) | Documents get their look from a few layout markers the app draws | Accepted | Built |
| [0025](0025-skills-a-thread-loads.md) | Threads load Loom's own skills from a plugin in the checkout | Accepted | Built |
| [0026](0026-shuttle-writes-through-the-api.md) | The Shuttle changes Loom only through its API | Accepted; amended by 0031 | Built |
| [0027](0027-shuttle-starts-a-thread-the-owner-asks-for.md) | The Shuttle starts a Thread the owner asks for, and the ask and generate errands retire | Accepted; amended by 0032 and 0036 | Built |
| [0028](0028-a-thread-opens-a-pull-request.md) | A Thread opens a pull request when its work is ready | Accepted; amended by 0038 | Built |
| [0029](0029-a-pin-is-artifact-metadata.md) | A pin is a line of the artifact's own metadata | Accepted | Built |
| [0030](0030-shuttle-e2e-tests-under-a-token-budget.md) | The Shuttle's end-to-end tests run real Claude Code, on demand, under a token budget | Accepted | Built |
| [0031](0031-shuttle-has-loom-tools-not-bash.md) | The Shuttle has a few wide Loom tools, and no Bash | Accepted; amended by 0035 and 0061 | Built |
| [0032](0032-a-thread-that-ends-wakes-the-shuttle.md) | A Thread that ends wakes the Shuttle, which may start only a follow-on the owner approved | Accepted; amended by 0036 | Built |
| [0033](0033-estimate-unpriced-stretches.md) | A stretch Claude Code never priced gets a rough, rule-based estimate | Accepted | Built |
| [0034](0034-a-comment-wakes-threads-only-with-at-loom.md) | An owner's task-page comment reaches or wakes a Thread only when it says @loom | Accepted | Built |
| [0035](0035-shuttle-has-read-only-bash.md) | The Shuttle has Bash for read-only commands | Accepted | Built |
| [0036](0036-shuttle-develops-loom-under-a-charter.md) | The Shuttle develops Loom under a charter | Accepted | Decided |
| [0037](0037-loom-threads-write-only-inside-loom.md) | Loom's Threads write only inside Loom and run only safe Bash | Accepted; amended by 0056 | Decided |
| [0038](0038-a-review-thread-reviews-and-the-server-merges.md) | A review Thread reviews and Loom's server merges | Accepted | Decided |
| [0039](0039-the-retro-hears-feedback-and-keeps-a-scoreboard.md) | The retro hears the owner's feedback and keeps a scoreboard | Accepted | Decided |
| [0040](0040-loom-makes-the-worktree-when-data-is-in-the-repo.md) | Loom makes a Thread's worktree when the data folder lies in the repository | Accepted | Built |
| [0041](0041-reads-are-open-writes-are-listed.md) | Reads are open to every run; each write a run needs is listed | Accepted | Built |
| [0042](0042-loom-follows-origin-main-not-the-merges-it-sees.md) | Loom follows origin/main, not the merges it sees | Accepted; amended by 0043 | Built |
| [0043](0043-loom-exits-to-restart-only-under-launchd.md) | Loom exits to restart only under launchd | Accepted | Built |
| [0044](0044-loom-wakes-the-shuttle-after-a-restart.md) | Loom wakes the Shuttle after it restarts on merged code | Accepted | Built |
| [0045](0045-a-fixed-bug-comes-with-its-property-test.md) | A fixed bug comes with its property test | Accepted | Built |
| [0046](0046-a-thread-hands-other-tasks-changes-through-its-report.md) | A Thread hands a change to another task through its report | Accepted | Built |
| [0047](0047-a-merge-closes-a-task-only-when-its-exit-criteria-hold.md) | A merge closes a task only when its exit criteria hold | Accepted | Built |
| [0048](0048-the-owners-word-merges-a-pr-loom-refused.md) | The owner's word merges a PR Loom refused | Accepted | Built |
| [0049](0049-the-merge-rule-waits-for-pending-ci.md) | The merge rule waits for pending CI | Accepted | Built |
| [0050](0050-the-owner-sets-the-charter-in-settings.md) | The owner sets the charter in Settings, and no agent writes config.json | Accepted; amended by 0057 | Built |
| [0051](0051-wake-the-shuttle-only-when-an-end-needs-it.md) | Wake the Shuttle only when a Thread's end needs it | Accepted; amended by 0058 | Built |
| [0052](0052-code-older-than-main-merges-nothing.md) | Code older than main merges nothing | Accepted | Built |
| [0053](0053-loom-rebases-a-charter-pr-that-main-left-conflicting.md) | Loom rebases a charter PR that main left conflicting | Accepted | Built |
| [0054](0054-loom-hands-each-thread-its-adr-number.md) | Loom hands each Thread its ADR number | Accepted | Built |
| [0055](0055-the-head-read-waits-out-a-short-outage.md) | The head read waits out a short outage | Accepted | Built |
| [0056](0056-the-sandbox-bounds-a-loom-threads-editors.md) | The sandbox, not the command list, bounds a Loom Thread's in-place editors | Accepted | Built |
| [0057](0057-the-config-deny-rule-stops-a-shell-only-in-the-sandbox.md) | The config.json deny rule stops a shell write only inside the sandbox | Accepted | Built |
| [0058](0058-a-review-the-budget-refused-starts-once-it-allows.md) | A review the budget refused starts once it allows | Accepted | Built |
| [0059](0059-one-rebase-or-fix-up-thread-per-pr-at-a-time.md) | One rebase or fix-up Thread per PR at a time | Accepted | Built |
| [0060](0060-a-review-a-restart-cut-off-starts-after-it.md) | A review a restart cut off starts after it | Accepted | Built |
| [0061](0061-the-shuttle-saves-a-claude-automation-the-owner-asks-for.md) | The Shuttle saves a Claude automation the owner asks for | Accepted | Built |
| [0063](0063-a-re-review-blocks-only-on-changes-since-the-approve.md) | A re-review blocks only on changes since the approve | Accepted | Built |
| [0064](0064-loom-runs-no-agent.md) | Loom runs no agent; the owner's own agent attaches to it | Accepted | Partly built |

## Adding one

Copy the shape of an existing file: a title, then Status, Date, Implementation and Design lines, then `## Context`, `## Decision`, `## Consequences`. Keep it under about 250 words; detail belongs in the design page it links.

- Status is `Proposed`, `Accepted`, `Accepted; amended by NNNN`, or `Superseded by NNNN`.
- An accepted ADR is not rewritten. To change a decision, add a new ADR and set the old one's status to superseded, or to amended when only part of it changes. The Status and Implementation lines are the only ones updated in place.
- Add the row to the table above and update the design page in the same change.
