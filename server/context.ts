// What an outside coding agent reads when it starts work in one of the owner's repositories.

import { realpathSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { DATA, listArtifacts, listMemory, listProjectSlugs, listTasks, projectDir, readInstructions, readProject } from "./store";
import { isClosed, type TaskStatus } from "./types";

/** Claude Code keeps at most 10,000 characters of a hook's output, and past that only a short preview. */
const LIMIT = 9_500;
const TASKS = 12;
const TASK_ORDER: TaskStatus[] = ["in-progress", "review", "blocked", "todo"];

/** The path with its links resolved, or as given when it does not exist. */
function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** The main checkout of a git worktree, which may lie anywhere on disk; undefined outside a repository. */
function mainCheckout(dir: string): string | undefined {
  try {
    const r = Bun.spawnSync(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: dir, stderr: "ignore" });
    return r.success ? dirname(r.stdout.toString().trim()) : undefined;
  } catch {
    return undefined;
  }
}

/** The project whose codebase, or whose own folder in Loom, holds this directory or its main checkout; the deepest one wins. */
export function projectAt(dir: string): string | undefined {
  const main = mainCheckout(dir);
  const at = [dir, ...(main ? [main] : [])].map(real);
  return listProjectSlugs()
    .flatMap((slug) => [projectDir(slug), ...readProject(slug).repos.map((r) => r.path)].map((path) => ({ slug, path: real(path) })))
    .filter((root) => at.some((d) => `${d}${sep}`.startsWith(`${root.path}${sep}`)))
    .sort((a, b) => b.path.length - a.path.length)[0]?.slug;
}

/** The project's instructions, standing, open tasks and memory index. Memory comes last, because it is what gets cut to fit. */
export function projectContext(slug: string): string {
  const p = readProject(slug);
  const dir = projectDir(slug);
  const open = listTasks(slug)
    .filter((t) => t.id !== "T-000" && !isClosed(t.status))
    .sort((a, b) => TASK_ORDER.indexOf(a.status) - TASK_ORDER.indexOf(b.status) || a.priority.localeCompare(b.priority));
  const pinned = listArtifacts(slug).filter((a) => a.pinned);
  const section = (heading: string, lines: string[]) => (lines.length ? ["", `## ${heading}`, "", ...lines] : []);
  const out = [
    `# Loom project: ${p.name} (${slug})`,
    "",
    `Loom is the owner's notebook for this project. Its files are in ${dir}: memory/<name>.md, artifacts/, tasks/. Read one when the work calls for it. Write back through the Loom tools, with project "${slug}"; the formats are in ${join(DATA, "CLAUDE.md")}.`,
    ...section("The owner's instructions", readInstructions(slug) ? [readInstructions(slug)] : []),
    ...section("Where it stands", p.summary ? [p.summary] : []),
    ...section("Open tasks", [
      ...open.slice(0, TASKS).map((t) => `- ${t.id} ${t.status} ${t.priority} ${t.title}`),
      ...(open.length > TASKS ? [`- and ${open.length - TASKS} more in tasks/`] : []),
    ]),
    ...section("Pinned documents", pinned.map((a) => `- artifacts/${a.name}: ${a.title}`)),
  ].join("\n");

  const memory = section("Memory", listMemory(slug).map((m) => `- ${m.name}: ${m.description}`));
  const more = "- and more in memory/MEMORY.md";
  let text = out;
  for (const line of memory) {
    if (text.length + line.length + more.length + 2 > LIMIT) return `${text}\n${more}`.slice(0, LIMIT);
    text += `\n${line}`;
  }
  return text;
}
