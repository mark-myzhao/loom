# 0041. Reads are open to every run; each write a run needs is listed

- Status: Accepted; amended by 0062
- Date: 2026-11-28
- Implementation: Built
- Design: [develop/constraints.md](../design/develop/constraints.md)

## Context

On 2026-11-28 four Threads, an ingest run and the Shuttle each had a read refused: a Thread could not run `gh run view` to read a failing CI run, ingest could not call a connector's read tool, and the Shuttle could not read GitHub. The owner: "a lot of trouble came from over restricted permission control. let's really not limit too much especially on the read-only part; for the write part, you need to carefully review to make sure every write we need does have permission". Separately, a reader or agent tool list saved in Settings replaced the defaults, so a tool added to the defaults never reached the owner's runs.

## Decision

- One list of read-only tools, `READ_TOOLS` in `server/permissions.ts`, goes to every kind of run: the file and web tools and the read calls of the claude.ai connectors (Claude Docs, Google Docs, Drive, Sheets, Slides).
- GitHub reads (`gh pr`/`run`/`workflow`/`issue`/`repo`/`release` view and list, `gh search`, `gh status`) go to the Shuttle and to Threads on `loom`; none writes a file or changes GitHub. The Shuttle also gets WebFetch and WebSearch.
- A Thread on `loom` gets more read-only shell commands and git reads, the writes a resumed branch needs (`git merge origin/main`, `git rebase --continue`/`--skip`/`--abort` with `GIT_EDITOR=true`, `git push --force-with-lease origin` for the rebased branch, `gh pr ready`), and `Agent`, so a skill's subagents run under its limits.
- Saved `allowedTools` add to the defaults instead of replacing them; the reader's `disallowedTools` takes a tool away.

Writes stay where ADR 0031, 0035 and 0037 put them: the Shuttle through Loom's tools, a Thread on `loom` by path inside the two folders and under the sandbox, reader runs by Write and Edit.

## Consequences

Reads no longer need a decision per tool. A connector read tool not on the list is still refused, and `gh api` stays off because it can write. The Shuttle has no sandbox, so its shell stays limited to commands that cannot write; reader runs, which read untrusted pages, keep no shell. A tool the owner removes from a saved list comes back on the next load unless the reader's `disallowedTools` names it.
