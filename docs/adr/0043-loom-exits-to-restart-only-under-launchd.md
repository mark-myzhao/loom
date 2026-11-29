# 0043. Loom exits to restart only under launchd

- Status: Accepted
- Date: 2026-11-28
- Implementation: Built
- Design: [develop/pipeline.md](../design/develop/pipeline.md#running-merged-code)

## Context

Loom restarts on merged code by fast-forwarding its checkout and exiting, for launchd's `KeepAlive` to start it again ([ADR 0042](0042-loom-follows-origin-main-not-the-merges-it-sees.md)). On 2026-11-29 it merged PR #37, passed the boot check, fast-forwarded and exited, but the owner had started it by hand, with no LaunchAgent installed, so it stayed down for nearly two hours. From Loom's side nothing had failed, so it asked no question; and a server that has exited cannot ask one.

## Decision

The LaunchAgent that `scripts/launchd.sh install` writes sets `LOOM_SUPERVISOR=launchd` in Loom's environment, and Loom exits to restart only when that variable is set. Without it Loom still fast-forwards the checkout, then keeps running the old code and asks once, on the task its merge named or on `T-000`, to be restarted by hand. This is the same question a main that cannot run gets, so the board shows it and the charter's starts stop until a restart.

## Consequences

An existing LaunchAgent written before this change lacks the variable: Loom asks instead of restarting until the owner runs `scripts/launchd.sh install` again. A restart by hand runs the new code, but nothing of Loom's settles the question, so the owner's note does.
