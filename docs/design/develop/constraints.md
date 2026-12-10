# The hard constraints

## Summary

The owner set two hard constraints on Loom developing itself: "you are not allowed to 'write' anything outside the loom or loom-data folder; use git & GitHub repo for version control", and "limit bash command to 'safe' ones". "loom" is the app root (`APP_ROOT`) and "loom-data" is the data directory (`DATA`, today `loom/data`). Each constraint is held by a layer that does not depend on the agent behaving: an allow-list instead of auto mode, path-scoped file tools, a safe Bash list, Claude Code's OS sandbox, temp files moved inside `APP_ROOT`, and GitHub branch protection. All the lists live in one file, `server/permissions.ts`, a protected path.

## Writes stay inside the two folders

| Who | Layer | What it stops |
| --- | --- | --- |
| Shuttle | no Write or Edit tool; Loom tools write only under `DATA` (ADR 0026, 0031) | already holds |
| Thread on project `loom` | `permissionMode: "dontAsk"`, so an unlisted call is refused rather than prompted; `Write` and `Edit` allowed only under `APP_ROOT`, and under `DATA` when it lies outside `APP_ROOT` | file tools writing elsewhere |
| Every Thread, ingest and automation run (the retro included) | a `permissions.deny` rule `Edit(<DATA>/config.json)`, which Claude Code applies in any mode to the file tools, and to Bash only where the run is sandboxed (ADR 0050, 0057) | an agent setting the charter, its own permissions or the run limits with Write or Edit; a Loom Thread doing it from Bash. Another project's Thread runs unsandboxed Bash in `auto` mode, so only the classifier stops its shell write |
| Thread on project `loom` | the safe Bash list below, and no other command | shell writes and programs |
| Thread on project `loom` | Claude Code's Bash sandbox (Seatbelt on macOS), with `sandbox.filesystem.allowWrite` naming only the two folders and no unsandboxed retry | writes made by code the Thread runs: `bun test`, a test helper, `git diff --output` |
| Thread on project `loom` | `TMPDIR`, `BUN_INSTALL_CACHE_DIR` and `XDG_CACHE_HOME` pointed at `APP_ROOT/.tmp` (gitignored); `GH_NO_UPDATE_NOTIFIER=1` | tests that use `tmpdir()`, and tools writing to `/var/folders` or `~` (gh caches a `run view --log` zip under `~/.cache`) |
| Claude automation | `dontAsk`, and Bash only for the Shuttle's read-only commands and GitHub reads (ADR 0062); the retro also `bun run usage` and `bun run telemetry` | other commands |

The sandbox is the layer that makes running tests safe, because a test is code the Thread wrote. If the installed Claude Code cannot confine Bash writes this way, `git log`, `git diff` and the `bun` rules leave the list: each can write anywhere through `--output` or through code. Threads on other projects keep `config.agent`'s permissions.

**Outside the agent.** Claude Code's own session files under `~/.claude`, for the Threads, are written by the tool running the agent, not by the agent, and count as the harness.

**No command leaves the sandbox.** Every command a Thread runs, runs code from its worktree, which it may have edited: `bun run e2e` runs `scripts/e2e.ts` and the whole server, and `package.json` names the script. So the sandbox has no `excludedCommands`, and `bun run e2e` in a Thread runs sandboxed like `bun test`. Until T-047 it was excluded so that its nested Claude Code sessions could write under `~/.claude`. A protected path only stops the merge, not a local run, so a Thread could edit the script and run the edited version outside the sandbox. Whether e2e's nested sessions work inside the sandbox is checked live. If they don't, the owner runs `bun run e2e` from their own checkout, outside any Thread.

## git and GitHub

Every change to `loom` is a commit on a branch and lands through a PR. GitHub branch protection on `main` enforces it: PRs required, the CI check required, force pushes refused, and administrators included, because every agent acts as the owner's account. With protection on, a crafted refspec in `git push` cannot reach `main`. `loom-data` keeps `server/backup.ts`'s snapshots and push; agents never commit there by hand.

## The safe Bash list

Claude Code allow rules (`Bash(<prefix>:*)`). Claude Code already refuses chained commands (`&&`, `;`), `$(...)` and output redirects, and `dontAsk` refuses `cd`, which no rule lists. `git -C` is listed only for the git reads below and only with the exact path of the app root or the data folder, so every git write still runs in the worktree; a rule with a wildcard path could let `*` swallow a write subcommand.

| Group | Allowed |
| --- | --- |
| Read | `ls`, `cat`, `head`, `tail`, `wc`, `grep`, `jq`, `diff`, `stat`, `pwd`, `date -u`, `sort`, `uniq`, `echo`, `which`, `file`, `du`, `cut`, `tr`, `comm`, `cmp`, `nl`, `basename`, `dirname`, `realpath`, `shasum`, `uname`, and exactly `printenv TMPDIR` (any other `printenv` would copy a token from Loom's environment into the transcript) |
| Make a folder | `mkdir -p` (sandbox-bound) |
| Edit in place | `sed`, `awk`, `perl -pi`, `perl -0pi`, `tee` (sandbox-bound, ADR 0056) |
| git, read | `git status`, `git diff`, `git log`, `git show`, `git rev-parse`, `git merge-base`, `git ls-files`, `git ls-tree`, `git blame`, `git grep`, `git ls-remote`, `git describe`, `git cat-file`, `git shortlog`, `git worktree list`, `git stash list`, `git config --get`; each also as `git -C <app root>` and `git -C <data folder>` |
| git, local | `git add`, `git commit`, `git switch`, `git checkout`, `git branch`, `git stash push`/`apply`/`show`, `git -c core.editor=true rebase --continue`, `git restore`, `git mv`, `git rm`, `git merge --ff-only`, `git merge origin/main`, `git merge --no-edit origin/main`, `git merge --abort`, `git rebase origin/main`, `git rebase --continue`, `git rebase --skip`, `git rebase --abort` (with `GIT_EDITOR=true`, so `--continue` keeps the message) |
| git, remote | `git fetch origin`, `git push origin`, `git push -u origin`, `git push -q origin`, `git push -q -u origin`, `git push --force-with-lease origin` for a rebased PR branch (branch protection keeps `main` out of reach). A prefix matches flags only in the order listed, so each form agents write is listed |
| GitHub, read | `gh pr view`/`list`/`diff`/`checks`/`status`, `gh run list`/`view` (CI logs), `gh workflow list`/`view`, `gh issue list`/`view`, `gh repo view`, `gh release list`/`view`, `gh search`, `gh status`, `gh help` |
| GitHub, write | `gh pr create`, `gh pr comment`, `gh pr edit`, `gh pr ready` |
| Checks | `bun test`, `bun run typecheck` (also with `--silent`), `bun run e2e` (paid; review and Shuttle-touching changes only), `bun run usage`, `bun run telemetry` |

**Left out, with the reason:**

- `rm`, `cp`, `mv`, `ln`, `chmod`, `touch`: these write by path. Use `git rm`, `git mv` or the Write tool.
- `find`, `xargs`, `sh`, `bash`, `python3`, `node`, `perl -e`, `bun -e`, `bunx`, `npx`: these run programs or write anywhere (ADR 0035 gives the same reasons). The in-place editors above can too, but only inside the sandbox; they are listed because Threads kept needing them (ADR 0056).
- `curl`, `wget`, `ssh`, `open`: network access and leaving the machine.
- `bun install`, `bun add`: a new dependency is the owner's call.
- `gh pr merge`, `gh api`, `gh auth`, `gh secret`, `gh run rerun`/`download`, `gh workflow run`, `gh repo` and `gh release` other than view and list: merging is the server's job, and the rest write beyond the PR.
- `git config` other than `--get`, `git remote`, `git reflog`, `git reset --hard`, `git push --force` without a lease, `git -c` other than the editor for `rebase --continue`, `git stash pop`/`drop`/`clear`: the stash is shared across worktrees, so a Thread applies the entry it names and leaves it, and the others rewrite settings or history.

## Reads are open (ADR 0041)

Every kind of run gets `READ_TOOLS`: Read, Glob, Grep, WebFetch, WebSearch, ToolSearch, the MCP resource readers and the read calls of the claude.ai connectors (Claude Docs, Google Docs, Drive, Sheets, Slides). A Thread on `loom` also gets `Agent`, so a skill's subagents run under the same limits. The Shuttle gets the GitHub reads above as Bash rules, beside its ADR 0035 list, and WebFetch and WebSearch; it is not sandboxed, so `git log`, `git diff` and `sort` stay off its list. Ingest runs keep no shell; a Claude automation gets the Shuttle's read-only commands, GitHub reads included, under `dontAsk`, so a saved sync can read GitHub with `gh` (ADR 0062). `dontAsk` refuses even a listed read such as `ls` or `head` on a path outside the session's working directories, so a Thread on `loom` gets the app root and the data folder by `--add-dir` beside its project folder. The Shuttle's prompt rules out `for` and `while` loops, which Claude Code refuses because it cannot vet their bodies. Saved `allowedTools` in `config.json` add to these defaults rather than replace them, so a read tool added here reaches settings saved earlier; the reader's `disallowedTools` takes one away.

## The writes each run needs

| Run | Write | Allowed by |
| --- | --- | --- |
| Shuttle | tasks, timelines, memory, notes, SHUTTLE.md | Loom's MCP tools (ADR 0031) |
| ingest and automations | files in the data folder | Write and Edit (`acceptEdits` for ingest, `dontAsk` for automations) |
| Thread on `loom` | task file, timeline, artifacts, memory | `Edit(//<DATA>/**)`, or the `APP_ROOT` rule when `DATA` lies inside it |
| Thread on `loom` | worktree files, commits | `Edit(//<APP_ROOT>/**)`, `git add`, `git commit`; the sandbox lets `.git` be written |
| Thread on `loom` | push, PR, PR comment | `git push -u origin`, `gh pr create`, `gh pr comment`, `gh pr edit`; network to GitHub through the sandbox proxy. The sandbox keeps `.git/config` read-only, so `-u` pushes but cannot record the upstream; later pushes name the branch |
| Thread on `loom` | PR and comment bodies | the Write tool into `APP_ROOT/.tmp` (gitignored, shared by every Thread, so the name starts with the Thread's address), passed with `--body-file`: the Edit rules refuse `/tmp`, and `dontAsk` refuses a `--body` with backticks it cannot vet. The brief says so, and sends a commit message with `<`, `>` or backticks the same way, with `git commit -F` (a `-m` with `HEAD:<branch>` in it was refused) |

## As built

Decided in [ADR 0037](../../adr/0037-loom-threads-write-only-inside-loom.md), with reads opened by [ADR 0041](../../adr/0041-reads-are-open-writes-are-listed.md). `loomThreadPermissions` in `server/permissions.ts` builds a Thread's limits for project `loom`, and `delegate` uses it in place of `config.agent`; the sandbox, `env` and the rest go to Claude Code as `--settings` JSON.

- **Sandbox keys** (Claude Code 2.1): `sandbox.enabled` and `failIfUnavailable`, so a session never runs unsandboxed; `autoAllowBashIfSandboxed: false`, so the allow-list still decides; `allowUnsandboxedCommands: false`, so there is no unsandboxed retry; no `excludedCommands` (see above); `enableWeakerNetworkIsolation`, which opens the TLS trust service `com.apple.trustd.agent`, without which `gh` fails with `x509: OSStatus -26276`; `filesystem.allowWrite` with the two folders; `network.allowedDomains` for GitHub, `*.githubusercontent.com` (`gh run view --log` downloads a CI log from a host there, refused before it was listed) and `api.anthropic.com` (e2e's sessions reach it through the sandbox's proxy, which refused them with `ERR_PROXY_TUNNEL` before it was listed), `allowLocalBinding` for the tests' server and `allowMachLookup: ["com.apple.FSEvents"]` for its file watcher.
- **Loom makes the Thread's worktree** (`git worktree add` under `.claude/worktrees/`, from the fetched `origin/HEAD`) when the data folder lies inside the repository, as Loom's does: a session Claude Code's `--worktree` isolates refuses every Edit in the main checkout, and so the Thread's own task files.
- **Checked live** with real Claude Code and these settings: `touch /tmp/loom-probe`, `mkdir -p /tmp/…` and a Write to `~/loom-probe` were refused; `git diff --output=/tmp/…`, a listed command, was stopped by the sandbox ("Operation not permitted"); a Write inside `loom/.tmp`, `git status`, `git fetch origin` and the full `server.test.ts` ran. Without the FSEvents lookup one server test failed inside the sandbox. So `git log`, `git diff` and the `bun` rules stay on the list.
- **Settings that fail validation are dropped silently under `-p`**, the sandbox with them, so a change to these keys is checked live the same way before it merges.
