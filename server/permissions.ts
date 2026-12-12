// Every permission list Loom gives a Claude Code session, in one file, so that a change to what an
// agent may do, or to what Loom merges without the owner, is a change to this file, which only the
// owner merges (docs/design/develop/constraints.md).

import { mkdirSync } from "node:fs";
import { join, sep } from "node:path";
import type { TimelineEvent } from "./types";

/**
 * Every read-only tool a run may use (ADR 0041): files, the web, and the read calls of the claude.ai
 * connectors, which an unlisted call refuses headless. A claude.ai artifact link is a Claude Doc, which
 * WebFetch sees only as a placeholder. A connector the session lacks just has no matching tool.
 */
const READ_TOOLS = ["Read", "Glob", "Grep", "WebFetch", "WebSearch", "ToolSearch", "ListMcpResourcesTool", "ReadMcpResourceTool",
  ...["Claude_Docs__read", "Claude_Docs__guide", "Claude_Docs__query", "Google_Docs__read_doc",
    "Google_Drive__search_files", "Google_Drive__read_file_content", "Google_Drive__get_file_metadata",
    "Google_Drive__list_recent_files", "Google_Drive__list_file_revisions", "Google_Drive__get_file_permissions",
    "Google_Drive__list_shared_drives", "Google_Drive__get_shared_drive_metadata",
    "Google_Sheets__get_spreadsheet", "Google_Sheets__get_values",
    "Google_Slides__read_presentation", "Google_Slides__read_slide_page", "Google_Slides__read_slide_page_thumbnail",
  ].map((t) => `mcp__claude_ai_${t}`)];

/** GitHub reads: none writes a file or changes GitHub, so the Shuttle, unsandboxed, may run them too. */
const GH_READ = ["gh pr view", "gh pr list", "gh pr diff", "gh pr checks", "gh pr status", "gh run list", "gh run view",
  "gh workflow list", "gh workflow view", "gh issue list", "gh issue view", "gh repo view", "gh release list",
  "gh release view", "gh search", "gh status", "gh help"];

/**
 * Read-only commands safe to run unsandboxed (ADR 0035), GitHub reads included. No find, sed, awk, rg
 * or git log: unsandboxed, each can write a file or run a program.
 */
const SHELL_READ = ["ls", "cat", "head", "tail", "wc", "grep", "jq", "diff", "stat", "git status", ...GH_READ]
  .map((c) => `Bash(${c}:*)`);

/** Reader runs: every read tool, Write and Edit, no shell; automationPermissions adds read-only commands. */
export const READER_PERMISSIONS = {
  permissionMode: "acceptEdits",
  allowedTools: [...READ_TOOLS, "Write", "Edit"],
  // Leaving Bash off the allow-list is not enough: acceptEdits auto-approves read-only shell commands.
  disallowedTools: ["Bash"],
};

/**
 * A Claude automation is a reader run that may also run the read-only commands, so a saved sync can
 * read GitHub with gh (ADR 0062); the charter's retro also reads usage and telemetry (ADR 0039).
 * dontAsk refuses every other command, which acceptEdits would let through when read-only.
 */
export function automationPermissions(reader: { allowedTools: string[]; disallowedTools: string[] }, retro: boolean) {
  return {
    permissionMode: "dontAsk",
    allowedTools: [...reader.allowedTools, ...SHELL_READ,
      ...(retro ? ["Bash(bun run usage:*)", "Bash(bun run telemetry:*)"] : [])],
    disallowedTools: reader.disallowedTools.filter((t) => t !== "Bash"),
  };
}

/**
 * config.json holds the charter and the run permissions, which only the owner sets (ADR 0050). Every
 * agent run that can write files carries this deny rule in its settings; Claude Code applies it in any
 * permission mode to the file tools, and to Bash only in a sandboxed run (Loom Threads, ADR 0057).
 */
export const configDenied = (data: string) => ({ permissions: { deny: [`Edit(/${join(data, "config.json")})`] } });

/** Threads, unless config.agent overrides them. */
export const THREAD_PERMISSIONS = {
  permissionMode: "auto",
  allowedTools: [...READ_TOOLS, "Write", "Edit"],
};

/**
 * The Shuttle changes files only through Loom's tools (ADR 0031) and reads freely (ADR 0041). Bash runs
 * only the read-only commands listed; any other is refused (ADR 0035).
 */
export const SHUTTLE_PERMISSIONS = {
  permissionMode: "default",
  tools: ["Read", "Glob", "Grep", "Bash", "WebFetch", "WebSearch"],
  allowedTools: ["Read", "Glob", "Grep", "WebFetch", "WebSearch", "mcp__loom", ...SHELL_READ],
};

/** The project whose Threads develop Loom itself and get the limits below in place of config.agent's. */
export const LOOM_PROJECT = "loom";

const GIT_READ = ["git status", "git diff", "git log", "git show", "git rev-parse", "git merge-base", "git ls-files",
  "git ls-tree", "git blame", "git grep", "git ls-remote", "git describe", "git cat-file", "git shortlog", "git worktree list",
  "git stash list", "git config --get"];

/**
 * The safe Bash list: the sandbox keeps every one of these, the in-place editors included, writing only
 * inside the two folders and reaching only the listed hosts (ADR 0056).
 */
const SAFE_BASH = [
  "ls", "cat", "head", "tail", "wc", "grep", "jq", "diff", "stat", "pwd", "date -u", "sort", "uniq", "mkdir -p",
  "echo", "which", "file", "du", "cut", "tr", "comm", "cmp", "nl", "basename", "dirname", "realpath", "shasum", "uname",
  "sed", "awk", "perl -pi", "perl -0pi", "tee",
  ...GIT_READ,
  "git add", "git commit", "git switch", "git checkout", "git branch", "git restore", "git mv", "git rm", "git merge --ff-only",
  "git merge origin/main", "git merge --no-edit origin/main", "git rebase origin/main", "git rebase --continue",
  "git -c core.editor=true rebase --continue", "git rebase --skip", "git rebase --abort", "git merge --abort", "git fetch origin",
  // The stash is shared across worktrees, so no pop or drop: apply takes the entry the Thread names.
  "git stash push", "git stash apply", "git stash show",
  // A prefix rule matches flags only in the order listed, so the forms agents write are each listed.
  "git push origin", "git push -u origin", "git push -q origin", "git push -q -u origin", "git push --force-with-lease origin",
  ...GH_READ, "gh pr create", "gh pr comment", "gh pr edit", "gh pr ready",
  "bun test", "bun run typecheck", "bun run --silent typecheck", "bun run e2e", "bun run usage", "bun run telemetry",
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
  // `git -C <path>` only for the read commands and the two folders' exact paths, so git writes still
  // run only in the worktree; a wildcard path could swallow the subcommand and let a write through.
  const gitReadsIn = [appRoot, data].flatMap((r) => GIT_READ.map((c) => c.replace("git", `git -C ${r}`)));
  return {
    permissionMode: "dontAsk",
    // An Edit rule covers Write too; "//" marks an absolute path.
    // Agent: a skill's subagents (code review) run under these same limits.
    allowedTools: [...READ_TOOLS, "Skill", "Agent", ...roots.map((r) => `Edit(/${r}/**)`),
      ...[...SAFE_BASH, ...gitReadsIn].map((c) => `Bash(${c}:*)`),
      // Exact, not a prefix: any other printenv would copy a token in Loom's environment into the transcript.
      "Bash(printenv TMPDIR)"],
    settings: {
      ...configDenied(data),
      sandbox: {
        enabled: true,
        failIfUnavailable: true,
        autoAllowBashIfSandboxed: false,
        // No excludedCommands: every command runs code from the worktree, which the Thread may have edited,
        // so none may leave the sandbox, `bun run e2e` included (T-047).
        allowUnsandboxedCommands: false,
        // gh, a Go program, verifies TLS through the system trust service, com.apple.trustd.agent.
        enableWeakerNetworkIsolation: true,
        filesystem: { allowWrite: roots },
        // The server's tests listen on a local port, and its file watcher needs FSEvents. e2e's nested
        // Claude Code sessions call the Anthropic API through the sandbox's proxy.
        // `gh run view --log` downloads the log from a githubusercontent.com host GitHub redirects to.
        network: { allowedDomains: ["github.com", "api.github.com", "*.githubusercontent.com", "api.anthropic.com"], allowLocalBinding: true, allowMachLookup: ["com.apple.FSEvents"] },
      },
      // GIT_EDITOR: git rebase --continue and git merge keep the message instead of waiting on an editor.
      // XDG_CACHE_HOME: `gh run view --log` caches the log zip there, by default under ~/.cache.
      env: { TMPDIR: tmp, BUN_INSTALL_CACHE_DIR: join(tmp, "bun"), XDG_CACHE_HOME: join(tmp, "cache"), GH_NO_UPDATE_NOTIFIER: "1", GIT_EDITOR: "true" },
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
 * and answers with its output, or undefined when it fails; `pollMs` is the wait between 30 reads of pending CI.
 */
export async function mergeRefusal(
  log: TimelineEvent[], reviewer: string, startedAt: string, url: string | undefined,
  gh: (...args: string[]) => Promise<string | undefined>, pollMs = 60_000,
): Promise<string | undefined> {
  // Strictly after the run's start: an approve in the same millisecond was written before it.
  if (!log.some((e) => e.type === "review" && e.detail === "approve" && e.by === reviewer && e.time > startedAt))
    return "the review run wrote no approve";
  if (!url) return "no Thread report names the PR by its URL";
  const builder = log.find((e) => e.type === "comment" && /^T-\d+\.\d+$/.test(e.by) && e.body.includes(url))?.by;
  if (builder === reviewer) return "the review run is the run that built it";
  // CI still running, or GitHub not answering, is waited out for half an hour (ADR 0049): only a check
  // that failed refuses at once. `--json` exits 0 whatever the checks say, so the buckets decide.
  for (let poll = 0; ; poll++) {
    const buckets = await gh("pr", "checks", url, "--json", "bucket", "-q", ".[].bucket");
    if (/fail|cancel/.test(buckets ?? "")) return "its checks failed";
    if (buckets && !buckets.includes("pending")) break;
    if (poll === 30) return "its checks did not pass within 30 minutes (still running, or gh could not read them)";
    await Bun.sleep(pollMs);
  }
  const pr = JSON.parse((await gh("pr", "view", url, "--json", "mergeable,files")) ?? "{}");
  if (pr.mergeable !== "MERGEABLE") return "it does not merge cleanly";
  const files: { path: string; changeType: string }[] = pr.files ?? [];
  // An old ADR's Status line is updated in place when a new one amends it (docs/adr/README.md), so a
  // change to only that line reverses no decision (ADR 0062). The new Status must name, last, an ADR
  // this PR adds, so a Rejected or a dangling "Superseded by" still waits. Lines count from the first hunk.
  const diff = files.some((f) => ADR.test(f.path) && f.changeType === "MODIFIED") ? (await gh("pr", "diff", url)) ?? "" : "";
  const added = files.filter((f) => ADR.test(f.path) && f.changeType === "ADDED").map((f) => f.path.slice(9, 13));
  const statusOnly = (path: string) => {
    const file = diff.split(/^diff --git /m).find((d) => d.startsWith(`a/${path} b/${path}\n`)) ?? "";
    const lines = file.slice(file.indexOf("\n@@") + 1).split("\n").filter((l) => /^[+-]/.test(l));
    const to = /^\+- Status: (?:Accepted; amended by|Superseded by) .*?(\d{4})$/.exec(lines[1] ?? "");
    return lines.length === 2 && lines[0]!.startsWith("-- Status: ") && added.includes(to?.[1] ?? "");
  };
  const touched = files.filter((f) => PROTECTED.test(f.path)
    || (ADR.test(f.path) && f.changeType !== "ADDED" && !(f.changeType === "MODIFIED" && statusOnly(f.path))));
  if (touched.length) return `it changes protected paths: ${touched.map((f) => f.path).join(", ")}`;
  return undefined;
}

/**
 * The owner's word that merges PRs Loom refused (ADR 0048): the numbers in a message that is nothing
 * but the order, as in "merge #49 and #50", so "merge conflicts on #31?" merges nothing. The server
 * reads it only from a request with the owner's token, which no agent's text carries, so the Shuttle
 * relaying "the owner approved" merges nothing.
 */
export const ownersMergeWord = (text: string) =>
  (/^\s*merge(\s*(#\d+|,|and))+[\s.!]*$/i.test(text) ? [...text.matchAll(/#(\d+)/g)].map((m) => m[1]!) : []);
