# 0061. The Shuttle saves a Claude automation the owner asks for

- Status: Accepted
- Date: 2026-12-09
- Implementation: Built
- Design: [shuttle/context.md](../design/shuttle/context.md#R7-The-Shuttles-permissions-are-an-allow-list)

## Context

ADR 0031 left automations out of the Shuttle's tools, because a command automation runs a shell. So when the owner agreed an automation's prompt with the Shuttle and asked "could you set it up for me?", it could not, and the owner had to paste the prompt into the Automations page by hand: manual work against Loom's goal of spending less of the owner's attention.

## Decision

The Shuttle gets a sixth Loom tool, `automation`, that adds an automation (no id) or changes one (an id, with only the fields that change). The server holds the limits:

- **On the owner's word only.** Like recording an approval, it is accepted only while the Shuttle's run answers the owner, never in a woken turn.
- **A Claude prompt only.** The automation saved is `kind: claude`, a reader run with no shell; a call that asks for `kind: command` is refused, not quietly turned into a Claude one. The tool also refuses to change a command automation, and the one the charter names as its retro, which the owner sets in Settings (ADR 0050).
- **Signed.** Every automation save records `savedBy` (`me` for the owner's routes, `shuttle` for the tool) and `savedAt`; the Automations page shows "saved by the Shuttle 5m ago" on its row.

The tool neither runs nor deletes an automation; those stay the owner's, on the page.

## Consequences

Amends ADR 0031: the Shuttle has six tools, and of automations it may write only a Claude one the owner asked for. The routes keep refusing automation writes without the owner's token. A Claude automation the Shuttle saves with a time runs every day at the owner's cost, so the page names who saved it.
