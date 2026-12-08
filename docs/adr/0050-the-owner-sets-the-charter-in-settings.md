# 0050. The owner sets the charter in Settings, and no agent writes config.json

- Status: Accepted; amended by 0057
- Date: 2026-12-04
- Implementation: Built
- Design: [develop/charter.md](../design/develop/charter.md#the-charter)

## Context

ADR 0036 put the charter in `config.json` so only the owner sets it, but Settings showed only its retro: the daily budget and the cap on live Threads were edited in the file, and today's spend was nowhere in the dashboard. Asked by the Shuttle to raise the budget in Settings, the owner found no way to see or change it. The file was also less closed than the design said: `PUT /api/config` needs the owner's token, but every agent that writes files could edit it: a Loom Thread may Edit anything under the data folder, reader runs (ingest, automations, the charter's own retro) have unscoped Write and Edit and mostly start in the data folder, and other projects' Threads have unscoped Write and Edit too. A prompt injected through a source an ingest or the retro reads could raise the budget.

## Decision

Settings shows today's spend on charter runs, the same sum the server checks a Shuttle's start against, and lets the owner set `dailyUsd` and `threads` beside the retro. The server rejects a negative budget or cap, and Settings keeps the last number when the owner clears a field, so a cleared field does not save a $0 budget. Every agent run that can write files carries a `permissions.deny` rule for `<DATA>/config.json` in its settings: Threads on any project, ingest, automations and the retro. Claude Code applies a deny rule in every permission mode, to its file tools and to its Bash sandbox, so no agent's request or edit changes the charter. The Shuttle has no file tools and changes `config.json` through no Loom tool. Shell automations are the owner's own commands and run as written.

## Consequences

Amends ADR 0036: the charter, `project` aside, is set in Settings. No agent can edit `config.json` now, even when a task or a prompt asks it to; such a change goes through the owner. The deny rule is a permission setting, so it is checked by a live probe after the merge, like every other change to a run's permissions.
