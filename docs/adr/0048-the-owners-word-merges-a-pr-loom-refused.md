# 0048. The owner's word merges a PR Loom refused

- Status: Accepted
- Date: 2026-12-03
- Implementation: Built
- Design: [develop/pipeline.md](../design/develop/pipeline.md#the-merge-rule)

## Context

When the merge rule (ADR 0038) refuses a PR, for a protected path or a missing approve, Loom asks the owner to merge it by hand. On 2026-12-03 the owner answered the Shuttle "approving both" for two refused PRs, then asked why Loom could not merge them: the Shuttle has no merge tool, so the approval still cost a trip to GitHub. The owner wants less manual work. The limit to keep is that a protected-path PR merges only on the owner's own word, never on an agent's.

## Decision

A message the owner sends from the dashboard, to the Shuttle or as a note, that is nothing but `merge` and PR numbers (`merge #49 and #50`) makes the server merge each named PR that Loom refused and has not seen merged, whatever the refusal was. The server reads the words only from a request that carries the owner's token (ADR 0012). Loom's refusal question names the words and the PR's head commit, and the merge is pinned to that head (`--match-head-commit`), so the owner's yes covers only the commits they were asked about. A PR Loom never refused is not merged this way. The matching lives in `server/permissions.ts`, a protected path.

## Consequences

Amends ADR 0038: the owner, not only GitHub, can override a refusal, from where they already talk to Loom. A free-form yes ("approving both") does not merge: the words are fixed so that the server, not a model, decides that the owner meant a merge, and the Shuttle asks for them. The owner token stops an agent's text from merging, not a deliberate forgery by code a Thread runs; that code could already call GitHub as the owner, so the boundary is no weaker than before.
