# 0037. Loom's Threads write only inside Loom and run only safe Bash

- Status: Accepted; amended by 0056
- Date: 2026-11-28
- Implementation: Decided
- Design: [develop/constraints.md](../design/develop/constraints.md)

## Context

The owner's hard constraints for Loom developing itself: write nothing outside the `loom` and `loom-data` folders, use git and GitHub for version control, and run only safe Bash. A Thread runs in Claude Code's auto mode today, where a classifier decides its Bash commands, so no rule stops it writing elsewhere.

## Decision

A Thread on project `loom` gets `permissionMode: "dontAsk"` with an allow-list: Read, Glob and Grep; Write and Edit only under the two folders; and the safe Bash list in the design page, with nothing else. Claude Code's Bash sandbox confines writes by code the Thread runs, such as tests, to the same two folders, with no unsandboxed retry. `TMPDIR` and Bun's cache point at `loom/.tmp`. GitHub branch protection on `main`, administrators included, makes every change land through a PR. All the lists live in `server/permissions.ts`. Claude Code's own session files under `~/.claude` count as the harness, not as a write by Loom.

## Consequences

`rm`, `sed`, `find`, `curl`, `bun install` and `gh pr merge` are out of a Loom Thread's reach; a new dependency is the owner's call. If the sandbox cannot confine Bash writes, `git log`, `git diff` and the `bun` rules leave the list. Threads on other projects keep `config.agent`.
