# 0039. The retro hears the owner's feedback and keeps a scoreboard

- Status: Accepted
- Date: 2026-11-28
- Implementation: Built (handover step 11): Loom adds the two passes to the retro's prompt and the two Bash rules to its run
- Design: [usage/telemetry.md](../design/usage/telemetry.md#the-retros-feedback-pass-and-scoreboard)

## Context

The owner's second goal is that Loom improves from wishes and feature requests in Shuttle and Thread sessions and from its usage and telemetry. Loom records all three already, and nothing reads them on a schedule.

## Decision

The daily retro gains a Feedback pass: it greps the owner's lines in transcripts, notes and comments since the last retro for wishes, complaints and repeated questions, and files each one no open task covers as a finding. Its run gets `bun run usage` and `bun run telemetry`, and its artifact opens with a scoreboard, one row per day, of attention, cost and failure metrics. The Shuttle also files a wish the owner states as a Loom task at once.

## Consequences

Amends the retro automation's prompt. A feature proposal cites the scoreboard row it should move, and later retros check whether it moved. The retro adds no store.
