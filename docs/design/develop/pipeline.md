# Build, review, merge

## Summary

A change to Loom goes through three steps, each its own run: a build Thread writes it and opens a PR, a review Thread, a fresh session on the same task, checks it and writes a verdict, and Loom's server merges it in code when CI is green, the review approved, it merges cleanly and no protected path changed. Every Thread branches from a freshly fetched `origin/main`, and a new ADR takes the next number free on `main` and the open PRs. The server sees PRs the owner merged by hand, and whenever `origin/main` moves, by its merge or the owner's, it restarts itself on the new code once a boot check passes. What starts each step is [charter.md](charter.md).

## Build Thread

The server runs `git fetch origin` and starts the Thread's worktree from `origin/main`, so the brief does not depend on the agent doing it and no Thread builds on a stale `main`. The Thread writes the change with tests, runs `bun test` and `bun run typecheck`, and runs `bun run e2e` when the change touches the Shuttle. It opens the PR with `loom-thread:pr` (ADR 0028).

**A fixed bug comes with its property test.** A bug found in Loom, by a retro, a Thread or the owner, gets a test of the property it broke, over generated inputs where the code allows, named after the task that recorded it (`T-032: …`). The fix lands with it. A bug still open gets a `test.failing` naming its task, which passes while the bug is there and turns red once it is fixed; the fix makes it a plain test. A bug in a model's behaviour, or that only a live run shows, is listed on its task with the reason it has no test. Pure properties are in `server/bugs.test.ts`, ones that need the running server in `server/server.test.ts` (ADR 0045).

**ADR numbers.** A new ADR takes the next number free on both `origin/main` and the open PRs (`gh pr list`, then `gh pr diff --name-only` on each), so two Threads running at once do not take the same number. The Thread brief carries this rule.

## Review Thread

The Shuttle starts it with the purpose `review PR #n`. It gets a review brief and a `code-review` skill in `plugins/thread/skills/` (ADR 0025), which checks the PR against the repository's standards and the task's spec. It reruns the checks, posts its findings as a PR comment, and ends by writing one timeline event: `review | approve` or `review | changes`. GitHub does not let an account approve its own PR, and every Thread acts as the owner's account, so the verdict lives on the timeline. On `changes`, the Shuttle starts a fix-up Thread on the same branch; after two rounds of `changes` the PR goes to the owner as a digest question.

## The merge rule

Code in the server, run when a review Thread ends. It merges with `gh pr merge --squash --delete-branch` only if all of these hold:

1. The `approve` event was written during that review run (the run's diff of what it wrote), and the review run is not the run that built the PR.
2. `gh pr checks` is green: CI runs `bun test` and `bun run typecheck` on GitHub's machines (`.github/workflows/ci.yml`).
3. `gh pr view --json mergeable` says it merges cleanly.
4. No **protected path** changed: `server/permissions.ts`, `CLAUDE.md`, `AGENTS.md`, `plugins/`, `.claude/`, `.github/`, `package.json`, `bun.lock`, `scripts/e2e.ts`, and any ADR file that already exists on `main`. A new ADR is fine; a changed one reverses a decision.

When any condition fails, or a check errors instead of answering (gh missing, output that is not JSON), the task goes to `review` with one question for the digest. Protected paths are the files that hold the constraints, the pipeline and the dependencies, so the pipeline can never loosen its own limits without the owner. No Thread ever runs `gh pr merge`: a rule in code cannot be talked into a merge.

## Seeing merges

When the board loads, and at most once a minute, the server runs `gh pr view --json state` for each task in `review` that names a PR. A PR the owner merged by hand moves its task to `done` with a comment; a closed one gets a question.

## Running merged code

Loom restarts itself; the owner does not click anything. Whenever its checkout is behind `origin/main`, however main moved (its own merge, the owner's on GitHub), once no run is active, the server:

1. **Checks the new code boots.** It starts `server/index.ts` from a worktree of the merged `origin/main`, on a spare port with a throwaway data directory, and waits for it to answer `GET /api/state`. The same boot test runs in `bun test`, so CI refuses a change that would not start.
2. **Fast-forwards** its own checkout to `origin/main`.
3. **Exits**, and launchd (`KeepAlive`) starts it again on the new code. Only a server the LaunchAgent started exits: `scripts/launchd.sh install` sets `LOOM_SUPERVISOR` in its environment. A server started any other way, which would stay down, keeps running the old code after the fast-forward and asks the owner once to restart it by hand ([ADR 0043](../../adr/0043-loom-exits-to-restart-only-under-launchd.md)).
4. **Wakes the Shuttle** once it is up again, with the commit it now runs and the task its merge named, so a follow-on Thread the owner approved to come after that task starts on the merged code without the owner writing ([ADR 0044](../../adr/0044-loom-wakes-the-shuttle-after-a-restart.md)).

A boot check that fails leaves the checkout and the running server as they were, stops the charter's starts and messages the owner at once. For the rare restart that fails after a passing check, the owner keeps a Claude Code automation outside Loom that restarts it.

## As built

Built: CI, the fresh base and the ADR rule. `.github/workflows/ci.yml` runs `bun run typecheck` and `bun test` on every PR and every push to `main`, as the job `check`, the name branch protection requires. Before a Thread starts in a worktree, `delegate` runs `git fetch origin` (up to 30 seconds) and passes `worktree.baseRef: "fresh"` in `--settings`, so Claude Code branches the worktree from the remote's default branch whatever the owner's own settings say; Claude Code's own fetch gives up after five seconds. The Thread brief carries the ADR-number rule.

Built: seeing merges. A task "names a PR" by the PR URLs in its latest Thread report, which the brief asks for. Loading the board (`GET /api/state`) checks each such task in `review` at most once a minute, in the background: when every PR it names is merged the task goes to `done` with a comment, and one closed unmerged asks a question once. Both are signed `loom`, the server's own author.

Built: the review Thread. A Thread whose purpose starts `review PR #n` gets the review brief in place of the build rule: it switches to the PR's head (detached, since the build Thread's worktree may still hold the branch), reruns the checks, reviews with `loom-thread:code-review` against `origin/main` and the task, working through both axes itself because a Thread has no sub-agents, posts one PR comment, sets the task back to `review`, and writes its report, naming the PR by URL, then the `review | approve` or `review | changes` event.

Built: the merge rule and the restart. The rule and the protected paths live in `server/permissions.ts`, not beside the code that calls them, so a PR that loosens the rule is itself a protected path; otherwise a merged change to `index.ts` could switch the rule off for every PR after it. When a review Thread on project `loom` ends, the server leaves a `changes` verdict to the Shuttle, and otherwise checks, in order: an `approve` signed with the review Thread's address after its run started; a Thread report naming the PR by URL, whose first signer is not the reviewer; `gh pr checks` exits 0; `gh pr view --json mergeable,files` says `MERGEABLE` and lists no protected path and no ADR with a `changeType` other than `ADDED`. Then `gh pr merge --squash --delete-branch` and the task goes to `done`, signed `loom`; a refusal sets `review` and asks one question naming the reason. The server restarts on a new main once no run is active, checked every minute, when a run ends and right after a merge: `git fetch origin` (asynchronous, 60 seconds at most); nothing to do unless `HEAD..origin/main` has commits; the checkout must be on `main`; the boot check in a detached worktree of `origin/main` under the temp directory, sharing the checkout's `node_modules`, on a random port with an empty data directory, 30 seconds at most; a check that a run did not start meanwhile; `git merge --ff-only origin/main`; `restartedFor` in `state.json` set to the merged task (`loom/T-000` for a main moved outside a task); then `process.exit(0)`. The next server start clears `restartedFor` and wakes the Shuttle with `Loom restarted on <short sha>, merged for <task>`; that turn counts the task as one whose Thread ended, so its approved follow-on may start. So a PR the owner merges by hand restarts Loom within the minute even when no task names it. Any failure leaves the server running and asks one question with the reason and the boot's error line: on the merged task when a merge on project `loom` (by the rule, or seen by hand) named one, otherwise on the project itself, `loom/T-000`, which the board shows while it asks. That `origin/main` is not tried again until main moves, even when a merge then names a task, and one check runs at a time, so the tick, a run's end and a merge seen later never ask twice. When a later main boots, Loom settles its restart question still open, on `loom/T-000` and on the task its merge named, with a comment of its own before it restarts, so the owner has nothing left to answer. Open means the latest question there is Loom's and no comment of Loom's follows it, whatever comes between. `bun test` covers each refusal and the restarts (a main that crashes, and one that boots, after Loom's merge and after a main moved outside Loom), against a scratch origin. A failed boot check also stops the charter's starts until Loom restarts ([charter.md](charter.md#as-built)). The rest of the page is not built yet; the steps are on [roadmap.md](../roadmap.md#handing-development-to-the-shuttle). Decided in [ADR 0038](../../adr/0038-a-review-thread-reviews-and-the-server-merges.md) and [ADR 0042](../../adr/0042-loom-follows-origin-main-not-the-merges-it-sees.md).
