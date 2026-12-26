# Attaching a coding agent

## Summary

The owner's own coding agent attaches to Loom through one skill, `skills/loom`. The skill has the agent fetch the project's background when it starts work, says what is worth writing back and when, and has it edit Loom's files directly. It needs only a shell, so it works in any agent that reads `SKILL.md`. Loom starts nothing on this path. Decided in [ADR 0064](../adr/0064-loom-runs-no-agent.md).

## Which project

`projectAt` in `server/context.ts` takes the agent's working directory and finds the project whose registered codebase, or whose own folder in Loom, holds it. The deepest match wins. A git worktree outside the codebase is matched through its main checkout. For a directory that belongs to no project the answer lists the projects there are.

## What a session starts with

`GET /api/context?cwd=<directory>` (or `?project=<slug>`) answers in plain text, written by `projectContext`: the owner's instructions whole, the project's Context, up to 12 open tasks, pinned documents, then the memory index. `INSTRUCTIONS.md` is limited to 4,000 characters, since every session reads all of it.

## Writing back

The agent edits the files as `<data>/CLAUDE.md` describes and signs timeline events `agent`; the server notices the change. Instructions are the owner's: `PUT /api/projects/<slug>/instructions` needs the owner's token, and the skill tells the agent to leave the file alone unless asked.

## Installing

The skill folder is linked, not copied, so it follows the checkout. Claude Code reads [`~/.claude/skills`](https://code.claude.com/docs/en/skills); Codex reads [`~/.agents/skills`](https://learn.chatgpt.com/docs/build-skills), and so do several others. The README has the commands.

## Limits

- An agent decides by itself when a skill applies. One line in its global instructions file makes loading the background a rule; the README gives it.
- Writing back depends on the agent's judgement. Nothing forces a check at the end of a session.
- Loom's files lie outside the repository the agent works in, so an agent with a sandbox may ask before it calls the server or edits them.
