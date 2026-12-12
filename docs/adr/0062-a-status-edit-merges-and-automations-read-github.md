# 0062. An ADR Status edit merges, and Claude automations read GitHub

- Status: Accepted
- Date: 2026-12-10
- Implementation: Built
- Design: [develop/pipeline.md](../design/develop/pipeline.md#the-merge-rule), [develop/constraints.md](../design/develop/constraints.md)

## Context

The retro of 2026-12-10 found two things that cost the owner attention. `docs/adr/README.md` asks a new ADR to set the old one's Status to "amended by" or "superseded by", but the merge rule (ADR 0038) protects any change to an existing ADR, so that one line turned three PRs into owner merges. And a Claude automation runs as a reader with no shell (ADR 0041), so the owner's saved GitHub sync, which runs a `grep` and two `gh` reads, would be refused at every step.

## Decision

The merge rule does not count an existing ADR as protected when the PR's diff changes only its `- Status:` line, to `Accepted; amended by …` or `Superseded by …` ending in the number of an ADR the same PR adds. Any other Status value, any other edit, a rename or a deletion still waits for the owner.

A Claude automation runs under `dontAsk` with the reader's tools plus the Shuttle's read-only commands, GitHub reads included (ADR 0035, 0041); the retro keeps its two extra commands. Ingest keeps no shell: it reads text the owner pasted from elsewhere, while an automation runs the owner's own saved instructions.

## Consequences

Amends ADR 0038 and ADR 0041. An agent can change an old ADR's Status without the owner, which marks a decision amended but changes none. An automation can read files and GitHub from the shell, which its Read and WebFetch tools already allowed in kind; it still cannot write from the shell.
