# 0050. The owner sets the charter in Settings, and no agent writes config.json

- Status: Accepted
- Date: 2026-12-04
- Implementation: Built
- Design: [develop/charter.md](../design/develop/charter.md#the-charter)

## Context

ADR 0036 put the charter in `config.json` so only the owner sets it, but Settings showed only its retro: the daily budget and the cap on live Threads were edited in the file, and today's spend was nowhere in the dashboard. Asked by the Shuttle to raise the budget in Settings, the owner found no way to see or change it. The file was also less closed than the design said: `PUT /api/config` needs the owner's token, but a Loom Thread may Edit anything under the data folder, `config.json` included.

## Decision

Settings shows today's spend on charter runs, the same sum the server checks a Shuttle's start against, and lets the owner set `dailyUsd` and `threads` beside the retro. The server rejects a negative budget or cap. A Loom Thread's settings carry a `permissions.deny` rule for `<DATA>/config.json`, which Claude Code applies to its file tools and its Bash sandbox, so no agent's request or edit changes the charter.

## Consequences

Amends ADR 0036: the charter, `project` aside, is set in Settings. A Thread can no longer edit `config.json` even when a task asks it to; such a change goes through the owner. The deny rule is a sandbox setting, so it is checked by a live probe after the merge, like every other change to a Thread's permissions.
