---
name: loom
description: The owner's notebook for each project - instructions, memory, documents and tasks. Use at the start of work in a repository, to load that project's background; whenever a decision is made, a lasting fact comes up, a document worth keeping is written, or a task starts or finishes; and when the owner asks what was decided, what is on their plate, or says to remember, note or file something.
---

# Loom

Loom keeps what the next session needs to know about each of the owner's projects. You do the
work; Loom only stores. Everything in it is markdown and JSON files that you read and edit directly.

## Start: load the project

```sh
curl -sG --noproxy '*' "${LOOM_URL:-http://127.0.0.1:4400}/api/context" --data-urlencode "cwd=$PWD"
```

This prints the owner's instructions, where the project stands, its open tasks, its memory index and
the folder that holds it all. Follow the instructions as you would an AGENTS.md. The rest is an
index: when a line bears on the work, read its file before you act on it.

If the answer is "no such project", it lists the projects there are. Pass `project=<slug>` instead
of `cwd` when the owner names one; otherwise write nothing to Loom. If nothing answers, Loom is not
running: tell the owner if the work needs it, and carry on.

For "what should I work on" across projects, `/api/state` returns every project with its tasks.
Lead with what waits on the owner (`blocked` and `review`), then open tasks by priority and due date.

## Write back

Write when it happens, not at the end: the session may stop before you get there.

| What happened | Where it goes |
| --- | --- |
| The owner settled a choice that outlives this task | `memory/<name>.md`, type `decision` |
| A lasting fact: a goal, who owns what, where something lives | `memory/<name>.md`, type `project`, `people` or `reference` |
| Something true only of one task | a `comment` in `tasks/T-nnn.log.md` |
| You began, finished or got stuck on a task that exists | its `status`, with a `comment` saying why |
| A report, plan or comparison worth keeping | `artifacts/<name>.md` |
| Work left for later that the owner agreed to | a new task |

Before your first write, read the matching section of the `CLAUDE.md` the context names. It defines
each format. Sign timeline events `agent`, and append the `created`, `status` or `field` event
yourself for every change to a task.

- One fact per memory entry. If an entry already covers the subject, change that one.
- Leave out what the repository already records: code structure, git history, AGENTS.md.
- Never store a secret or credential.
- Save what the owner decided, not your own guess. Put an open question to them instead.
- Finished work goes to `review`; `done` is the owner's word, or clear evidence you name.
- Change `INSTRUCTIONS.md` only when the owner asks.
- Never edit `MEMORY.md`, `GRAPH.md`, `config.json`, `automations.json`, `state.json` or `runs/`.

Say in half a sentence what you saved. If the owner hands you raw notes or a link to file, read
them, sort each fact by the table above, and list what you wrote.
