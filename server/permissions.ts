// Every permission list Loom gives a Claude Code session, in one file, so that a change to what an
// agent may do, or to what Loom merges without the owner, is a change to this file, which only the
// owner merges (docs/design/develop/constraints.md).

import { mkdirSync } from "node:fs";
import { join, sep } from "node:path";
import type { TimelineEvent } from "./types";

/**
 * Reader runs (ingest and automations): file tools, the web and the read-only Claude Docs tools, no shell.
 * A claude.ai artifact link is a Claude Doc, which WebFetch sees only as a placeholder.
 */
export const READER_PERMISSIONS = {
  permissionMode: "acceptEdits",
  allowedTools: ["Read", "Write", "Edit", "Glob", "Grep", "WebFetch", "WebSearch", "ToolSearch",
    "mcp__claude_ai_Claude_Docs__read", "mcp__claude_ai_Claude_Docs__guide"],
  // Leaving Bash off the allow-list is not enough: acceptEdits auto-approves read-only shell commands.
  disallowedTools: ["Bash"],
};

/**
 * The charter's daily retro is a reader run that also reads usage and telemetry (ADR 0039); dontAsk
 * refuses every other command, which acceptEdits would let through when read-only.
 */
export function retroPermissions(reader: { allowedTools: string[]; disallowedTools: string[] }) {
  return {
    permissionMode: "dontAsk",
    allowedTools: [...reader.allowedTools, "Bash(bun run usage:*)", "Bash(bun run telemetry:*)"],
    disallowedTools: reader.disallowedTools.filter((t) => t !== "Bash"),
  };
}

/** Threads, unless config.agent overrides them. */
export const THREAD_PERMISSIONS = {
  permissionMode: "auto",
  allowedTools: ["Read", "Write", "Edit", "Glob", "Grep"],
};

/**
 * The Shuttle changes files only through Loom's tools (ADR 0031). Bash runs only the read-only commands
 * listed; any other is refused (ADR 0035). No find, sed, awk, rg or git log: each can write a file or run a program.
 * The gh commands only read GitHub (ADR 0041); gh api, which can POST, stays out.
 */
export const SHUTTLE_PERMISSIONS = {
  permissionMode: "default",
  tools: ["Read", "Glob", "Grep", "Bash"],
  allowedTools: ["Read", "Glob", "Grep", "mcp__loom",
    ...["ls", "cat", "head", "tail", "wc", "grep", "jq", "diff", "stat", "git status",
      "gh pr view", "gh pr list", "gh pr checks", "gh run list", "gh run view"].map((c) => `Bash(${c}:*)`)],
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
    settings: {
      sandbox: {
        enabled: true,
        failIfUnavailable: true,
        autoAllowBashIfSandboxed: false,
        allowUnsandboxedCommands: false,
        // Its nested Claude Code sessions write their own files under ~/.claude, which is the harness, and
        // call the Anthropic API. An entry with no " *" matches only the bare command, without arguments.
        excludedCommands: ["bun run e2e *"],
        // gh, a Go program, verifies TLS through the system trust service, com.apple.trustd.agent.
        enableWeakerNetworkIsolation: true,
        filesystem: { allowWrite: roots },
        // The server's tests listen on a local port, and its file watcher needs FSEvents. An excluded
        // command still goes through the sandbox's proxy, so e2e's sessions need the API listed too.
        network: { allowedDomains: ["github.com", "api.github.com", "api.anthropic.com"], allowLocalBinding: true, allowMachLookup: ["com.apple.FSEvents"] },
      },
      env: { TMPDIR: tmp, BUN_INSTALL_CACHE_DIR: join(tmp, "bun"), GH_NO_UPDATE_NOTIFIER: "1" },
    },
  };
}

/**
 * Files that hold the constraints, the pipeline and the dependencies, so only the owner merges a
 * change to them; an ADR already on main counts too, because changing it reverses a decision.
 */
const PROTECTED = /^(server\/permissions\.ts|CLAUDE\.md|AGENTS\.md|package\.json|bun\.lock|scripts\/e2e\.ts)$|^(plugins|\.claude|\.github)\//;
const ADR = /^docs\/adr\/\d{4}-.+\.md$/;

/**
 * The merge rule (ADR 0038), here so that a change to it is a protected path: why Loom must not merge
 * the PR a review run ended on, or undefined when it may. `log` is the task's timeline; `gh` runs gh
 * and answers with its output, or undefined when it fails.
 */
export async function mergeRefusal(
  log: TimelineEvent[], reviewer: string, startedAt: string, url: string | undefined,
  gh: (...args: string[]) => Promise<string | undefined>,
): Promise<string | undefined> {
  if (!log.some((e) => e.type === "review" && e.detail === "approve" && e.by === reviewer && e.time >= startedAt))
    return "the review run wrote no approve";
  if (!url) return "no Thread report names the PR by its URL";
  const builder = log.find((e) => e.type === "comment" && /^T-\d+\.\d+$/.test(e.by) && e.body.includes(url))?.by;
  if (builder === reviewer) return "the review run is the run that built it";
  if ((await gh("pr", "checks", url)) === undefined) return "its checks are not green";
  const pr = JSON.parse((await gh("pr", "view", url, "--json", "mergeable,files")) ?? "{}");
  if (pr.mergeable !== "MERGEABLE") return "it does not merge cleanly";
  const touched = (pr.files ?? []).filter((f: { path: string; changeType: string }) =>
    PROTECTED.test(f.path) || (ADR.test(f.path) && f.changeType !== "ADDED"));
  if (touched.length) return `it changes protected paths: ${touched.map((f: { path: string }) => f.path).join(", ")}`;
  return undefined;
}
