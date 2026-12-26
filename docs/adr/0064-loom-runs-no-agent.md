# 0064. Loom runs no agent; the owner's own agent attaches to it

- Status: Accepted
- Date: 2026-12-25
- Implementation: Partly built
- Design: [attach.md](../design/attach.md)

## Context

Loom was meant to keep each project's memory, context, instructions and documents. It grew into a supervisor of headless Claude Code sessions, with its own queue, permissions, reviews, merges and budget, and most of what those sessions cost went into developing and reviewing Loom itself. The owner already works in a coding agent, and wants Loom to serve that one.

## Decision

Loom keeps files and shows them. It starts no model session of any kind: no Threads, no Shuttle, no ingest, no Claude automations. The owner's agent does the work and attaches through one skill, `skills/loom`: it loads the project's background at the start, says what is worth writing back and when, and edits Loom's files directly.

A project gains `INSTRUCTIONS.md`, the owner's standing instructions, which only they change.

The skill comes first and the run manager stays. That, and everything that depends on it, goes in a later change, once attaching has proved itself in daily use.

## Alternatives

A Claude Code plugin with a SessionStart hook and MCP tools would load the background every time and check each write. It was built and dropped: it serves one agent only, and adds a hook, a tool server and an installer to what one file of instructions and the existing file formats already do.

## Consequences

Filing notes, syncing a source and answering questions become things the owner asks their own agent. Nothing happens in Loom while no agent is attached. Until the removal lands, the older decisions about the Shuttle, Threads, reviews and the charter still describe running code; the change that removes it marks them superseded.
