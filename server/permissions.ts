// Every permission list Loom gives a Claude Code session, in one file, so that a change to what an
// agent may do is a change to this file, which only the owner merges (docs/design/develop/constraints.md).

/** Reader runs (ingest and automations): file tools and the web, no shell. */
export const READER_PERMISSIONS = {
  permissionMode: "acceptEdits",
  allowedTools: ["Read", "Write", "Edit", "Glob", "Grep", "WebFetch", "WebSearch", "ToolSearch"],
  // Leaving Bash off the allow-list is not enough: acceptEdits auto-approves read-only shell commands.
  disallowedTools: ["Bash"],
};

/** Threads, unless config.agent overrides them. */
export const THREAD_PERMISSIONS = {
  permissionMode: "auto",
  allowedTools: ["Read", "Write", "Edit", "Glob", "Grep"],
};

/**
 * The Shuttle changes files only through Loom's tools (ADR 0031). Bash runs only the read-only commands
 * listed; any other is refused (ADR 0035). No find, sed, awk, rg or git log: each can write a file or run a program.
 */
export const SHUTTLE_PERMISSIONS = {
  permissionMode: "default",
  tools: ["Read", "Glob", "Grep", "Bash"],
  allowedTools: ["Read", "Glob", "Grep", "mcp__loom",
    ...["ls", "cat", "head", "tail", "wc", "grep", "jq", "diff", "stat", "git status"].map((c) => `Bash(${c}:*)`)],
};
