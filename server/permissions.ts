// Every permission list Loom gives a Claude Code session, in one file, so that a change to what an
// agent may do is a change to this file, which only the owner merges (docs/design/develop/constraints.md).

import { mkdirSync } from "node:fs";
import { join, sep } from "node:path";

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

/** The project whose Threads develop Loom itself and get the limits below in place of config.agent's. */
export const LOOM_PROJECT = "loom";

/** The safe Bash list: given the sandbox, none of these writes outside the two folders or runs an arbitrary program. */
const SAFE_BASH = [
  "ls", "cat", "head", "tail", "wc", "grep", "jq", "diff", "stat", "pwd", "date -u", "sort", "uniq", "mkdir -p",
  "git status", "git diff", "git log", "git show", "git add", "git commit", "git switch", "git branch", "git restore",
  "git mv", "git rm", "git merge --ff-only", "git rebase origin/main", "git fetch origin", "git push origin", "git push -u origin",
  "gh pr create", "gh pr view", "gh pr list", "gh pr diff", "gh pr checks", "gh pr comment", "gh pr edit",
  "bun test", "bun run typecheck", "bun run e2e", "bun run usage", "bun run telemetry",
];

/**
 * A Thread on Loom writes only inside the app root and the data directory, and runs only safe Bash
 * (ADR 0037): dontAsk refuses anything unlisted, and the OS sandbox confines what its commands, tests
 * included, write. Temp files and Bun's cache move inside the app root, out of /var/folders and ~.
 */
export function loomThreadPermissions(appRoot: string, data: string) {
  const roots = data.startsWith(appRoot + sep) ? [appRoot] : [appRoot, data];
  const tmp = join(appRoot, ".tmp");
  mkdirSync(tmp, { recursive: true });
  return {
    permissionMode: "dontAsk",
    // An Edit rule covers Write too; "//" marks an absolute path.
    allowedTools: ["Read", "Glob", "Grep", "Skill", ...roots.map((r) => `Edit(/${r}/**)`), ...SAFE_BASH.map((c) => `Bash(${c}:*)`)],
    settings: JSON.stringify({
      sandbox: {
        enabled: true,
        failIfUnavailable: true,
        autoAllowBashIfSandboxed: false,
        allowUnsandboxedCommands: false,
        // Its nested Claude Code sessions write their own files under ~/.claude, which is the harness.
        excludedCommands: ["bun run e2e"],
        filesystem: { allowWrite: roots },
        // The server's tests listen on a local port, and its file watcher needs FSEvents.
        network: { allowedDomains: ["github.com", "api.github.com"], allowLocalBinding: true, allowMachLookup: ["com.apple.FSEvents"] },
      },
      env: { TMPDIR: tmp, BUN_INSTALL_CACHE_DIR: join(tmp, "bun"), GH_NO_UPDATE_NOTIFIER: "1" },
    }),
  };
}
