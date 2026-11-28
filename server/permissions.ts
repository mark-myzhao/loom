// Every permission list Loom gives a Claude Code session, in one file, so that a change to what an
// agent may do, or to what Loom merges without the owner, is a change to this file, which only the
// owner merges (docs/design/develop/constraints.md).

import { mkdirSync } from "node:fs";
import { join, sep } from "node:path";
import type { TimelineEvent } from "./types";

/**
 * Reads every run gets, whatever Settings say (ADR 0042): the owner asked that reads not be limited.
 * Each command writes no file and nothing to GitHub on its own, so it needs no sandbox; `git log`,
 * `git diff`, `sort` and `uniq` can write a file (`--output`, `-o`), so only a sandboxed Thread has them.
 */
export const READ_ONLY = ["Read", "Glob", "Grep", "WebFetch", "WebSearch", "ToolSearch",
  "mcp__claude_ai_Claude_Docs__read", "mcp__claude_ai_Claude_Docs__guide",
  ...["ls", "cat", "head", "tail", "wc", "grep", "jq", "diff", "stat", "pwd", "du", "which", "date -u",
    "git status", "git ls-files", "git rev-parse", "git merge-base", "git blame", "git cat-file",
    "gh pr view", "gh pr list", "gh pr diff", "gh pr checks", "gh pr status", "gh run list", "gh run view",
    "gh issue list", "gh issue view", "gh repo view", "gh release list", "gh release view",
    "gh workflow list", "gh workflow view", "gh search"].map((c) => `Bash(${c}:*)`)];

/**
 * Reader runs (ingest and automations): file tools, the web and the read-only Claude Docs tools.
 * A claude.ai artifact link is a Claude Doc, which WebFetch sees only as a placeholder.
 */
export const READER_PERMISSIONS = {
  permissionMode: "acceptEdits",
  allowedTools: ["Read", "Write", "Edit", "Glob", "Grep", "WebFetch", "WebSearch", "ToolSearch",
    "mcp__claude_ai_Claude_Docs__read", "mcp__claude_ai_Claude_Docs__guide"],
  disallowedTools: [] as string[],
};

/**
 * A reader run's lists from Settings, with every read added. A stored "Bash" deny, the old default,
 * would refuse the read-only commands too, so it goes. The charter's daily retro also runs usage and
 * telemetry (ADR 0039).
 */
export function readerPermissions(reader: { allowedTools: string[]; disallowedTools: string[] }, retro = false) {
  return {
    allowedTools: [...new Set([...reader.allowedTools, ...READ_ONLY,
      ...(retro ? ["Bash(bun run usage:*)", "Bash(bun run telemetry:*)"] : [])])],
    disallowedTools: reader.disallowedTools.filter((t) => t !== "Bash"),
  };
}

/** Threads, unless config.agent overrides them. */
export const THREAD_PERMISSIONS = {
  permissionMode: "auto",
  allowedTools: ["Read", "Write", "Edit", "Glob", "Grep"],
};

/**
 * The Shuttle changes files only through Loom's tools (ADR 0031) and reads freely (ADR 0042); any other
 * command is refused (ADR 0035). No find, sed, awk, rg or git log: each can write a file or run a program.
 */
export const SHUTTLE_PERMISSIONS = {
  permissionMode: "default",
  tools: ["Read", "Glob", "Grep", "Bash", "WebFetch", "WebSearch"],
  allowedTools: ["mcp__loom", ...READ_ONLY],
};

/** The project whose Threads develop Loom itself and get the limits below in place of config.agent's. */
export const LOOM_PROJECT = "loom";

/** The safe Bash list past the reads: given the sandbox, none of these writes outside the two folders or runs an arbitrary program. */
const SAFE_BASH = [
  "sort", "uniq", "mkdir -p", "git diff", "git log", "git show", "git reflog show", "git worktree list",
  "git add", "git commit", "git switch", "git branch", "git restore",
  "git mv", "git rm", "git merge --ff-only", "git rebase origin/main", "git fetch origin", "git push origin", "git push -u origin",
  "gh pr create", "gh pr comment", "gh pr edit", "gh pr ready",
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
    // Working directories, so a read-only command may name any path in them: Claude Code refuses one
    // outside them in dontAsk. Edit rights still come only from the Edit rules.
    addDirs: roots,
    // An Edit rule covers Write too; "//" marks an absolute path.
    allowedTools: [...READ_ONLY, "Skill", ...roots.map((r) => `Edit(/${r}/**)`), ...SAFE_BASH.map((c) => `Bash(${c}:*)`)],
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
        // `gh run view --log` follows a redirect to Actions' log storage.
        network: {
          allowedDomains: ["github.com", "api.github.com", "api.anthropic.com", "*.actions.githubusercontent.com", "*.blob.core.windows.net"],
          allowLocalBinding: true, allowMachLookup: ["com.apple.FSEvents"],
        },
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
