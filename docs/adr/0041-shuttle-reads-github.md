# 0041. The Shuttle reads GitHub with read-only gh commands

- Status: Accepted
- Date: 2026-11-28
- Implementation: Built
- Design: [shuttle/context.md](../design/shuttle/context.md#R7-The-Shuttles-permissions-are-an-allow-list)

## Context

Every gh command the Shuttle tried was refused, so it took each merge on the owner's word: it could not tell that a PR had landed on a branch other than `main`, or that `check` on `main` was red. The owner called that a bug.

## Decision

The Shuttle's Bash allow-list adds `gh pr view`, `gh pr list`, `gh pr checks`, `gh run list` and `gh run view`. None of them writes to GitHub or to a file. `gh api` (which can POST), `gh pr merge`, `gh pr comment`, `gh run rerun` and every other gh command stay out, so merging stays with the server (ADR 0038). Its directory is the data folder, which may not be the repository, so the prompt tells it to name a PR by its URL and the repository with `-R`. Amends ADR 0035.

## Consequences

The Shuttle can check a Thread's report against GitHub and tell the owner when `main` is red. It reaches GitHub with the owner's gh login, so it can read any repository that login reads.
