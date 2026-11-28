# 0042. Every run reads freely, and gets each write it needs

- Status: Accepted
- Date: 2026-11-28
- Implementation: Built
- Design: [develop/constraints.md](../design/develop/constraints.md#Reads-are-not-limited)

## Context

On 2026-11-28 four Thread runs, an ingest run and the Shuttle were refused calls they needed: a Thread could not read a failing CI run, open its PR or write its timeline, ingest could not read a Claude Doc, and the Shuttle could not read GitHub. The owner said: "a lot of trouble came from over restricted permission control. let's really not limit too much especially on the read-only part; for the write part, you need to carefully review to make sure every write we need does have permission (for shuttle, ingest, thread, etc)".

Part of it was not the lists at all. ADR 0040's fix, merged by hand, never ran: Loom restarted on a new main only after a merge it saw through a Thread report naming the PR, and that Thread could not write its report.

## Decision

- One read list, `READ_ONLY` in `server/permissions.ts`, goes to every run whatever Settings say: the file and web read tools, the read-only Claude Docs tools, and read-only shell and `gh` commands (`gh run view` included). Each writes no file and nothing to GitHub on its own, so it is safe without a sandbox. Commands that can write a file through an option (`git log --output`, `sort -o`) stay with the sandboxed Thread on `loom`.
- A reader run's stored "Bash" deny, the old default, is dropped, since it would refuse those commands too. The retro runs in the reader's mode, with usage and telemetry added.
- A Thread on `loom` and the Shuttle get the two folders as working directories, so a read-only command may name a path there; Edit rights still come only from the Edit rules, and the Shuttle has no edit tool. A Thread's sandbox also reaches GitHub Actions' log storage.
- The writes each kind of run needs are listed in the design page and each is allowed; anything outside the two folders stays refused.
- Loom restarts on any new origin/main once no run is active and it boots, the owner's merges by hand included.

Amends ADR 0035 (the Shuttle's Bash list) and ADR 0037 (the safe Bash list).

## Consequences

Reads no longer need a change to `server/permissions.ts`. Any run can read whatever the owner's gh login and file system can, which is the owner's call. The write limits and the live probe stay as ADR 0037 has them. Loom fetches origin each minute while idle.
