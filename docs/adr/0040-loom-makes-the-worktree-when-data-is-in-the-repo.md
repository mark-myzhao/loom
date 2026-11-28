# 0040. Loom makes a Thread's worktree when the data folder lies in the repository

- Status: Accepted
- Date: 2026-11-28
- Implementation: Built
- Design: [develop/constraints.md](../design/develop/constraints.md)

## Context

A Thread works in a git worktree that Claude Code makes with `--worktree`. Such a session is isolated: Claude Code refuses every Edit and Write in the main checkout, and no setting lifts that for one path. Loom's data folder lies inside Loom's own checkout, so a Thread on project `loom` could not write its task file, its timeline, its artifacts or the project memory.

## Decision

When the data folder lies inside the repository, `delegate` makes the worktree itself, where Claude Code would (`.claude/worktrees/<name>`, branch `worktree-<name>`, from the freshly fetched `origin/HEAD`), and starts the session in it without `--worktree`. Every other Thread keeps Claude Code's worktree and its isolation.

## Consequences

A Thread on `loom` loses Claude Code's worktree checks; `dontAsk` with the safe Bash list still refuses `cd`, `git -C` and chained commands, and its Edit rule and sandbox still keep writes inside the two folders. Its Edit rule also covers the owner's checkout, which sits inside `loom`. Loom does not remove these worktrees, as Claude Code did not under `-p`.
