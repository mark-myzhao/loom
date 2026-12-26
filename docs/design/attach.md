# Attaching a coding agent

## Summary

The owner's own coding agent attaches to Loom through the plugin in `plugins/loom`. A SessionStart hook opens the session with the project's instructions, standing, open tasks and memory index. Four MCP tools read that background and write tasks, memory and documents back. A skill says what to write and when. Loom starts nothing on this path. Decided in [ADR 0064](../adr/0064-loom-runs-no-agent.md).

## Which project

`projectAt` in `server/context.ts` takes the session's working directory and finds the project whose registered codebase, or whose own folder in Loom, holds it. The deepest match wins. A git worktree outside the codebase is matched through its main checkout. A directory that belongs to no project gets no output, so the plugin can stay on everywhere.

## What a session starts with

The hook posts its input to `POST /api/context` and prints the answer. `projectContext` writes it, in this order: the owner's instructions whole, the project's Context, up to 12 open tasks, pinned documents, then the memory index.

Claude Code keeps [at most 10,000 characters](https://code.claude.com/docs/en/hooks) of a hook's output and shows only a short preview past that. So the text stops at 9,500, and the memory index, which is last, is what gets cut, with a line that points to `MEMORY.md`. `INSTRUCTIONS.md` is limited to 4,000 characters so that room is left.

The hook runs at startup, after `/clear` and after a compaction. A resumed session already has the text. If Loom is not running, the hook says so in one line.

## What an agent can write

`POST /api/mcp/agent` serves these tools. Every task change is signed `agent`.

| Tool | Does |
| --- | --- |
| `context` | The text above, by directory or project, for an agent without the hook |
| `task` | Creates or changes a task, ticks its checklist, comments on it |
| `memory` | Adds an entry, or replaces the one of that name |
| `artifact` | Saves a new document and answers with its path |

No tool deletes, starts a run or changes `INSTRUCTIONS.md`; `PUT /api/projects/<slug>/instructions` needs the owner's token. Edits made straight to the files still work and are noticed, as before.

## Limits

- Writing back depends on the agent's judgement. No hook forces a check at the end of a session.
- The plugin is for Claude Code. Any agent that speaks MCP can use the tools, and calls `context` itself.
