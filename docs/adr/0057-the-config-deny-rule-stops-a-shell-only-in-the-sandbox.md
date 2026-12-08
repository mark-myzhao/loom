# 0057. The config.json deny rule stops a shell write only inside the sandbox

- Status: Accepted
- Date: 2026-12-07
- Implementation: Built
- Design: [develop/constraints.md](../design/develop/constraints.md#writes-stay-inside-the-two-folders)

## Context

ADR 0050 says Claude Code applies the `config.json` deny rule "to its file tools and to its Bash sandbox, so no agent's request or edit changes the charter". The sandbox half holds only where a run is sandboxed, and only Loom's own Threads are. Threads on other projects run in `auto` mode with unsandboxed Bash, so a shell write to `<DATA>/config.json` from one of them is stopped by auto mode's classifier alone. Reader runs have no shell, and the retro's shell runs only `bun run usage` and `bun run telemetry`.

## Decision

Keep the rules as they are and say what they do. The deny rule refuses Write and Edit of `config.json` in every run that has them. A Loom Thread's Bash cannot write the file either, because its sandbox applies the rule. Another project's Thread can still write it through Bash; only auto mode's classifier stands in the way. The owner chose this over closing the path: the machine is the owner's own, and correcting the record is the smaller change.

## Consequences

Amends ADR 0050: "no agent can edit `config.json`" holds for the file tools and for Loom Threads, not for another project's Bash. Closing that path later means sandboxing those Threads or taking their Bash; either is a new ADR.
