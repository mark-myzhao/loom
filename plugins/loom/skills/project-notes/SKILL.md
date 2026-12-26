---
name: project-notes
description: Keep the owner's Loom project up to date while you work. Use when a decision is made, a durable fact about the project comes up, a document worth keeping is written, a task starts or finishes, or the owner says to remember, note, file or track something, or asks what was decided.
---

# Loom project notes

Loom is where the owner keeps each project's instructions, memory, documents and tasks. You do
the work; Loom only stores what the next session needs. A session in one of the project's
codebases opens with a "Loom project" block. Without one, call the `context` tool with your working
directory. If that finds no project, write nothing to Loom unless the owner names one.

## Read

The opening block is an index. When a line bears on the work, read its file before you act on
it: `memory/<name>.md`, `tasks/<id>.md`, or a document in `artifacts/`. Follow the owner's
instructions there as you would a CLAUDE.md.

## Write back

Write when it happens, not at the end: the session may stop before you get there.

| What happened | Where it goes |
| --- | --- |
| The owner settled a choice that outlives this task | `memory`, type `decision` |
| A lasting fact: a goal, who owns what, where something lives | `memory`, type `project`, `people` or `reference` |
| Something true only of one task | `task` with its id and a `comment` |
| You began, finished or got stuck on a task that exists | `task` with its id, the new `status` and a `comment` saying why |
| A report, plan or comparison worth keeping | `artifact` |
| Work left for later that the owner agreed to | `task` without an id |

- One fact per memory entry. If an entry already covers the subject, reuse its name, which
  replaces it, and carry over what is still true.
- Leave out what the repository already records: code structure, git history, CLAUDE.md.
- Never store a secret or credential.
- Save what the owner decided, not your own guess. Put an open question to them instead.
- Finished work goes to `review`; `done` is the owner's word, or clear evidence you name.
- To change a document, edit the file at the path you were given.
- Change `INSTRUCTIONS.md` only when the owner asks.

Say in half a sentence what you saved. If the owner hands you raw notes or a link to file,
read them, sort each fact by the table above, and list what you wrote.
