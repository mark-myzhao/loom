# 0036. The Shuttle develops Loom under a charter

- Status: Accepted
- Date: 2026-11-28
- Implementation: Partly built: the server-enforced charter (handover step 10); not the daily turn and digest
- Design: [develop/charter.md](../design/develop/charter.md)

## Context

The owner wants to hand Loom's development to the Shuttle and set only its goals and hard constraints: less of their attention on development, and Loom improving itself from feedback, usage and telemetry. ADR 0027 and ADR 0032 let the Shuttle start a Thread only on the owner's word, so every step of every change waits for them.

## Decision

A `charter` in `config.json`, which only the owner can write, names one project, a daily budget and a cap on live Threads: `{ "project": "loom", "dailyUsd": 25, "threads": 2 }`. For that project the server accepts a Shuttle start in any turn while the day's spend on charter runs is below `dailyUsd` and fewer than `threads` of them are live. A new feature stays a proposal until the owner says yes. A daily turn after the 08:00 retro triages findings, starts the next tasks and ends with one digest whose decisions are yes/no questions; nothing else interrupts the owner but red CI on `main` and a failed restart.

## Consequences

Amends ADR 0027 and ADR 0032 for the charter's project only; other projects keep per-message consent. A Shuttle tricked by text it read can start a Thread on a Loom task and nothing more: what it spends and what merges are enforced in code (ADR 0037, ADR 0038).
