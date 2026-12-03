# 0046. A Thread hands a change to another task through its report

- Status: Accepted
- Date: 2026-12-02
- Implementation: Built
- Design: [threads/dispatch.md](../design/threads/dispatch.md#as-built)

## Context

A Thread changes only its own task's files, and an edge to another task adds context, never authority ([graph.md](../design/graph.md)). Threads still find changes other tasks need: a finding to note on a related task, a task their work has closed. With no way to hand such a change over, it fell to the owner by hand: one took three messages to explain, approve and check an edit on two other tasks' timelines, and another left closing a task for the owner to notice.

## Decision

The rule stays: a Thread does not change another task. It writes each change another task needs as a line `Needs you: <task address>: <the exact change>` in its report. When the Thread ends, Loom wakes the Shuttle ([ADR 0032](0032-a-thread-that-ends-wakes-the-shuttle.md)), which reports what needs the owner and does nothing a report asks for on its own; it puts each such line to the owner as a yes/no question and, on their yes, makes the change with its `task` tool, signed "shuttle".

## Consequences

A change to another task costs the owner one word instead of an edit, and every such change is still approved and recorded on the task it touches. The Shuttle's prompt needs no new rule; the brief carries the line's form. A Thread that writes the change in prose instead of the line still reaches the owner through the Shuttle's report, only less directly.
