# 0045. A fixed bug comes with its property test

- Status: Accepted
- Date: 2026-11-29
- Implementation: Built
- Design: [develop/pipeline.md](../design/develop/pipeline.md#build-thread)

## Context

Loom's bugs were found by retros, by Threads and by the owner, and fixed one by one, but only some fixes added a test, so nothing stopped a bug from coming back. Several did come back: refused Thread writes, saved tool lists hiding new defaults, stale worktree bases. On 2026-11-29 the owner asked to "turn every bug we've ever found in loom development into a property test".

## Decision

A bug found in Loom gets a test stating the property it broke, checked over generated inputs where the code allows, named after the task that recorded it. A fix lands with its test. A bug still open gets its test now as a `test.failing` that names its task, so `bun test` stays green and the test turns red when the bug is fixed, to be made a plain test in the fix. A bug in a model's behaviour, or in something only a live run shows, is listed with the reason it has no test. Pure properties live in `server/bugs.test.ts`; ones that need the running server go in `server/server.test.ts`.

## Consequences

CI runs every bug's test, and a test's name leads back to the task with the evidence. A review checks that a fix brings its test, as it checks any other rule of the build step. A `test.failing` also passes when it breaks for another reason, so each was checked once as a plain test to fail on its bug.
