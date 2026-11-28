# The hard constraints

## Summary

The owner set two hard constraints on Loom developing itself: "you are not allowed to 'write' anything outside the loom or loom-data folder; use git & GitHub repo for version control", and "limit bash command to 'safe' ones". "loom" is the app root (`APP_ROOT`) and "loom-data" is the data directory (`DATA`, today `loom/data`). Each constraint is held by a layer that does not depend on the agent behaving: an allow-list instead of auto mode, path-scoped file tools, a safe Bash list, Claude Code's OS sandbox, temp files moved inside `APP_ROOT`, and GitHub branch protection. All the lists live in one file, `server/permissions.ts`, a protected path.

## Writes stay inside the two folders

| Who | Layer | What it stops |
| --- | --- | --- |
| Shuttle | no Write or Edit tool; Loom tools write only under `DATA` (ADR 0026, 0031) | already holds |
| Thread on project `loom` | `permissionMode: "dontAsk"`, so an unlisted call is refused rather than prompted; `Write` and `Edit` allowed only under `APP_ROOT`, and under `DATA` when it lies outside `APP_ROOT` | file tools writing elsewhere |
| Thread on project `loom` | the safe Bash list below, and no other command | shell writes and programs |
| Thread on project `loom` | Claude Code's Bash sandbox (Seatbelt on macOS), with `sandbox.filesystem.allowWrite` naming only the two folders and no unsandboxed retry | writes made by code the Thread runs: `bun test`, a test helper, `git diff --output` |
| Thread on project `loom` | `TMPDIR` and `BUN_INSTALL_CACHE_DIR` pointed at `APP_ROOT/.tmp` (gitignored); `GH_NO_UPDATE_NOTIFIER=1` | tests that use `tmpdir()`, and tools writing to `/var/folders` or `~` |
| reader run (ingest, automations) | Bash only for the read list below (and, for the retro, `bun run usage` and `bun run telemetry`), plus what `acceptEdits` passes inside its directory under `DATA`; its `Write` and `Edit` are as Settings list them, bare by default, so not path-scoped | shell writes elsewhere; file-tool writes are not yet held |

## Reads are not limited

The owner's word on 2026-11-28 (ADR 0042): "let's really not limit too much especially on the read-only part". One list, `READ_ONLY`, goes to every run, whatever Settings say: `Read`, `Glob`, `Grep`, `WebFetch`, `WebSearch`, `ToolSearch`, the read-only Claude Docs tools, and the commands `ls`, `cat`, `head`, `tail`, `wc`, `grep`, `jq`, `diff`, `stat`, `pwd`, `du`, `which`, `date -u`, `git status`, `git ls-files`, `git rev-parse`, `git merge-base`, `git blame`, `git cat-file`, and `gh pr view|list|diff|checks|status`, `gh run list|view`, `gh issue list|view`, `gh repo view`, `gh release list|view`, `gh workflow list|view`, `gh search`. None writes a file or to GitHub on its own, so it is safe without a sandbox. A reader's stored "Bash" deny, the old default, is dropped, since it would refuse these too.

Claude Code refuses, in `dontAsk`, a read-only command that names a path outside the session's working directories. So a Thread on `loom` gets both folders, and the Shuttle Loom's checkout, as working directories (`--add-dir`); that grants no edit, which only the Edit rules do, and the Shuttle has no edit tool. The Read tool reads any path.

## The writes each run needs

| Run | Write | Allowed by |
| --- | --- | --- |
| Shuttle | tasks, timelines, memory, artifacts, notes, starting a Thread | its Loom tools (`mcp__loom`), which the server runs |
| ingest and automation runs | task files, timelines, memory, artifacts, inbox | `Write`/`Edit` in Settings, cwd under `DATA` |
| retro | its digest and scoreboard under `DATA` | as above |
| Thread on `loom` | task file, timeline, artifacts, memory | `Edit(//APP_ROOT/**)`, since `DATA` lies in it, or `Edit(//DATA/**)` when not |
| Thread on `loom` | code in its worktree, `.tmp` | `Edit(//APP_ROOT/**)`, `mkdir -p`, the sandbox's `allowWrite` |
| Thread on `loom` | commit, branch, push | `git add`, `git commit`, `git switch`, `git branch`, `git push origin`, `git push -u origin` |
| Thread on `loom` | open, edit and comment on its PR | `gh pr create`, `gh pr edit`, `gh pr ready`, `gh pr comment` |
| Thread on `loom` | tests and checks | `bun test`, `bun run typecheck`, `bun run e2e` (unsandboxed) |
| Thread elsewhere | as `config.agent` says | Settings |

Writes outside `loom` and `loom-data` stay refused, and the live probe below still checks it.

The sandbox is the layer that makes running tests safe, because a test is code the Thread wrote. If the installed Claude Code cannot confine Bash writes this way, `git log`, `git diff` and the `bun` rules leave the list: each can write anywhere through `--output` or through code. Threads on other projects keep `config.agent`'s permissions.

**Outside the agent.** Claude Code's own session files under `~/.claude`, for the Threads and for the nested sessions `bun run e2e` starts, are written by the tool running the agent, not by the agent, and count as the harness. `bun run e2e` is excluded from the sandbox for that reason, and `scripts/e2e.ts` is a protected path.

## git and GitHub

Every change to `loom` is a commit on a branch and lands through a PR. GitHub branch protection on `main` enforces it: PRs required, the CI check required, force pushes refused, and administrators included, because every agent acts as the owner's account. With protection on, a crafted refspec in `git push` cannot reach `main`. `loom-data` keeps `server/backup.ts`'s snapshots and push; agents never commit there by hand.

## The safe Bash list

Claude Code allow rules (`Bash(<prefix>:*)`). Claude Code already refuses chained commands (`&&`, `;`), `$(...)` and output redirects, and `dontAsk` refuses `cd` and `git -C`, which no rule lists.

| Group | Allowed |
| --- | --- |
| Read | the read list above, and `sort`, `uniq`, `git diff`, `git log`, `git show`, `git reflog show`, `git worktree list`, which can write a file through an option and so need the sandbox |
| Make a folder | `mkdir -p` (sandbox-bound) |
| git, local | `git add`, `git commit`, `git switch`, `git branch`, `git restore`, `git mv`, `git rm`, `git merge --ff-only`, `git rebase origin/main` |
| git, remote | `git fetch origin`, `git push origin`, `git push -u origin` (branch protection keeps `main` out of reach) |
| GitHub | `gh pr create`, `gh pr comment`, `gh pr edit`, `gh pr ready`; the sandbox reaches `github.com`, `api.github.com` and Actions' log storage (`*.actions.githubusercontent.com`, `*.blob.core.windows.net`) for `gh run view --log` |
| Checks | `bun test`, `bun run typecheck`, `bun run e2e` (paid; review and Shuttle-touching changes only), `bun run usage`, `bun run telemetry` |

**Left out, with the reason:**

- `rm`, `cp`, `mv`, `ln`, `chmod`, `touch`: these write by path. Use `git rm`, `git mv` or the Write tool.
- `sed`, `awk`, `find`, `xargs`, `sh`, `bash`, `python3`, `node`, `bun -e`, `bunx`, `npx`: these run programs or write anywhere (ADR 0035 gives the same reasons).
- `curl`, `wget`, `ssh`, `open`: network access and leaving the machine.
- `bun install`, `bun add`: a new dependency is the owner's call.
- `gh pr merge`, `gh api` (it can POST), `gh run rerun`, `gh repo` and `gh release` beyond `view`, `gh auth`, `gh secret`, `gh workflow run`: merging is the server's job, and the rest write beyond the PR.
- `git config`, `git remote`, `git reset --hard`, `git push --force`, `git stash`: the stash is shared across worktrees, and the others rewrite settings or history.

The Shuttle's Bash is the read list and nothing else (ADR 0035, amended by 0042).

## Running merged code

Loom restarts on a new `origin/main` once no run is active and that main boots (ADR 0038), for any merge, the owner's by hand included: once it waited for a merge seen through a Thread report naming the PR, so a hand-merged fix whose Thread could not write its report never ran (ADR 0042). A main that does not boot is checked again only when Loom merges again.

## As built

Decided in [ADR 0037](../../adr/0037-loom-threads-write-only-inside-loom.md). `loomThreadPermissions` in `server/permissions.ts` builds a Thread's limits for project `loom`, and `delegate` uses it in place of `config.agent`; the sandbox, `env` and the rest go to Claude Code as `--settings` JSON.

- **Sandbox keys** (Claude Code 2.1): `sandbox.enabled` and `failIfUnavailable`, so a session never runs unsandboxed; `autoAllowBashIfSandboxed: false`, so the allow-list still decides; `allowUnsandboxedCommands: false`, so there is no unsandboxed retry; `excludedCommands: ["bun run e2e *"]`, whose ` *` matches the command with or without arguments (a bare entry matches only the bare command, so `bun run e2e <case>` once ran sandboxed and could not reach the Anthropic API); `enableWeakerNetworkIsolation`, which opens the TLS trust service `com.apple.trustd.agent`, without which `gh` fails with `x509: OSStatus -26276`; `filesystem.allowWrite` with the two folders; `network.allowedDomains` for GitHub and `api.anthropic.com` (an excluded command still goes through the sandbox's proxy, which refused e2e's sessions with `ERR_PROXY_TUNNEL`), `allowLocalBinding` for the tests' server and `allowMachLookup: ["com.apple.FSEvents"]` for its file watcher.
- **Loom makes the Thread's worktree** (`git worktree add` under `.claude/worktrees/`, from the fetched `origin/HEAD`) when the data folder lies inside the repository, as Loom's does: a session Claude Code's `--worktree` isolates refuses every Edit in the main checkout, and so the Thread's own task files.
- **Checked live** with real Claude Code and these settings: `touch /tmp/loom-probe`, `mkdir -p /tmp/…` and a Write to `~/loom-probe` were refused; `git diff --output=/tmp/…`, a listed command, was stopped by the sandbox ("Operation not permitted"); a Write inside `loom/.tmp`, `git status`, `git fetch origin` and the full `server.test.ts` ran. Without the FSEvents lookup one server test failed inside the sandbox. So `git log`, `git diff` and the `bun` rules stay on the list.
- **Settings that fail validation are dropped silently under `-p`**, the sandbox with them, so a change to these keys is checked live the same way before it merges.
