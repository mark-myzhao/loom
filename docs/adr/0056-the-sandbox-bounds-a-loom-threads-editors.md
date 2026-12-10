# 0056. The sandbox, not the command list, bounds a Loom Thread's in-place editors

- Status: Accepted
- Date: 2026-12-07
- Implementation: Built
- Design: [develop/constraints.md](../design/develop/constraints.md)

## Context

ADR 0037 left `sed`, `awk` and every `git stash` but `list` off a Loom Thread's safe Bash list, because they run programs or write anywhere, or because the stash is shared across worktrees. The retro of 2026-12-07 found Threads still refused `git ls-tree`, `git checkout -b`, `git stash push`, `git -c core.editor=true rebase --continue`, `sed -i`, `perl -0pi`, `bun run --silent typecheck` and `tee -a` onto a task timeline. Each Thread found another way, at the cost of turns. The owner asked for them all to be allowed.

## Decision

- A Thread on `loom` may run `git ls-tree`, `git checkout`, `git stash push`/`apply`/`show`, `git -c core.editor=true rebase --continue`, `sed`, `awk`, `perl -pi`, `perl -0pi`, `tee` and `bun run --silent typecheck`.
- The OS sandbox is what bounds them: it confines every write to the app root and the data folder, and the network to the listed hosts. `bun test` already runs code the Thread wrote under the same sandbox.
- `git stash pop`, `drop` and `clear`, any other `git -c`, `perl -e` and any other `bun run --silent` stay refused.

## Consequences

Threads stop spending turns on workarounds for in-place edits, branch creation and the stash. An awk or perl program can start other programs, still inside the sandbox; the safe list no longer claims otherwise. `git stash apply` takes the entry a Thread names, and an entry it leaves stays on the shared stack, because drop is refused.
