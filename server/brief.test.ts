import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { taskPrompt } from "./prompts";
import * as store from "./store";

test("a Thread's brief is its task's neighbourhood: outlines, earlier Threads, memory", () => {
  store.initStorage();
  const p = store.createProject("Brief demo");
  store.createTask(p.slug, { title: "Plan" });
  store.createTask(p.slug, { title: "Build", parent: "T-001", body: "## Context\nFollow [[t-001-plan.md#Steps]].\n" });
  store.createArtifact(p.slug, { title: "Plan", task: "T-001", content: "# Plan\n\n## Goal\n\nShip.\n\n## Steps\n\n1. Build.\n" });
  store.saveMemory(p.slug, undefined, { name: "owner-reviews", description: "The owner reviews every change.", type: "decision" });

  // A first Thread ran and reported.
  const runId = "20261124120000-abcd";
  writeFileSync(join(store.runsDir(), `${runId}.json`), JSON.stringify({ id: runId, status: "done", turns: 12 }));
  store.appendEvent(p.slug, "T-002", { by: "me", type: "run", detail: `started in app · run ${runId}` });
  store.appendEvent(p.slug, "T-002", { by: "agent", type: "comment", body: "## Agent report\nBuilt the parser; tests pass." });

  const tasks = store.listTasks(p.slug);
  const brief = taskPrompt({
    project: p, task: tasks.find((t) => t.id === "T-002")!, worktree: true, ancestors: store.ancestorsOf(tasks, "T-002"), siblings: [],
  });
  expect(brief).toContain('artifacts/t-001-plan.md  "Plan"');
  expect(brief).toContain("open a pull request against the default branch");
  expect(brief).toContain("name it in your report by its URL");
  // T-019: a Thread checks the PR it names, reads the clock for its markers, and hands over changes to other tasks.
  expect(brief).toContain("gh pr view <n> --json state,commits shows it still open and holding your last commit");
  expect(brief).toContain("read the clock with `date -u +%Y-%m-%dT%H:%M:%S.000Z`");
  expect(brief).not.toContain("use it for timeline events");
  expect(brief).toContain('"Needs you: <task address>: <the exact change>"');
  expect(brief).toContain("on its own branch from origin's default branch");
  expect(brief).toContain("one at a time from it, with no cd, &&, ; or $(...)");
  expect(brief).toContain("takes the next number free on both origin's default branch and every open pull request");
  expect(brief).toMatch(/    Goal  L10-13 /);
  expect(brief).toMatch(/    Steps  L14-17 .*<- the section linked/);
  expect(brief).toContain('T-002.1  done  12 turns  report "Built the parser; tests pass."');
  expect(brief).toContain("(you are T-002.2)");
  expect(brief).toContain("owner-reviews: The owner reviews every change.");
  expect(brief).not.toContain("read them before you start");
  expect(brief).not.toContain(runId);
});

test("a Thread started to review PR #n gets the review brief: the code-review skill, one PR comment, a verdict event", () => {
  const p = store.createProject("Review demo");
  store.createTask(p.slug, { title: "Add the panel", status: "review" });
  const task = store.readTask(p.slug, "T-001")!;
  const brief = taskPrompt({ project: p, task, instructions: "review PR #42", worktree: true, ancestors: [], siblings: [] });
  expect(brief).toContain("You review pull request #42 against this task; you do not change its code, commit or push.");
  expect(brief).toContain("git switch --detach origin/<that branch>");
  expect(brief).toContain("loom-thread:code-review skill. The fixed point is origin/main");
  expect(brief).toContain("gh pr comment 42");
  expect(brief).toContain('set frontmatter status back to "review"');
  expect(brief).toContain("`<!-- event: <current ISO time> | T-001.1 | review | approve -->`");
  expect(brief).toContain("`<!-- event: <current ISO time> | T-001.1 | review | changes -->`");
  expect(brief).not.toContain("loom-thread:pr skill");
  // Any other purpose builds.
  const build = taskPrompt({ project: p, task, instructions: "fix the review comments", worktree: true, ancestors: [], siblings: [] });
  expect(build).toContain("loom-thread:pr skill");
  expect(build).not.toContain("| review | approve");
});

test("T-088: a review of a PR already approved on the task blocks only on what changed since the approved head", () => {
  const p = store.createProject("Re-review demo");
  store.createTask(p.slug, { title: "Add the panel", status: "review" });
  const [old, approved] = ["a".repeat(40), "b".repeat(40)];
  store.appendEvent(p.slug, "T-001", { by: "T-001.2", type: "review", detail: "approve", body: `PR #42 at ${old}. Worst finding: none.` });
  store.appendEvent(p.slug, "T-001", { by: "T-001.4", type: "review", detail: "approve", body: `PR #42 at ${approved}. Worst finding: none.` });
  store.appendEvent(p.slug, "T-001", { by: "T-001.6", type: "review", detail: "approve", body: `PR #7 at ${"c".repeat(40)}.` });
  store.appendEvent(p.slug, "T-001", { by: "T-001.8", type: "review", detail: "changes", body: `PR #42 at ${"d".repeat(40)}.` });
  const task = store.readTask(p.slug, "T-001")!;
  const brief = taskPrompt({ project: p, task, instructions: "review PR #42", worktree: true, ancestors: [], siblings: [] });
  expect(brief).toContain(`T-001.4 already approved this PR at ${approved}. Block only on what changed since then`);
  expect(brief).toContain(`git range-diff origin/main..${approved} origin/main..HEAD`);
  expect(brief).toContain("list a point about code that approve already saw as non-blocking");
  expect(brief).toContain("with `PR #42 at <the full head commit you reviewed>.` and the worst finding on the next line");
  // A PR with no approve on the task is reviewed in full.
  const first = taskPrompt({ project: p, task, instructions: "review PR #43", worktree: true, ancestors: [], siblings: [] });
  expect(first).not.toContain("already approved");
});

test("T-043: a fix-up Thread pushes to its PR's branch, and a Loom Thread keeps one ask's protected paths in one PR", () => {
  const p = store.createProject("Fixup demo");
  store.createTask(p.slug, { title: "Fix the panel", status: "review" });
  const task = store.readTask(p.slug, "T-001")!;
  const fix = taskPrompt({ project: p, task, instructions: "rebase PR #35", worktree: true, prBranch: "worktree-dash-t-001-ab12", ancestors: [], siblings: [] });
  expect(fix).toContain("a fresh git worktree detached at origin/worktree-dash-t-001-ab12");
  expect(fix).toContain("git push --force-with-lease origin HEAD:worktree-dash-t-001-ab12 after a rebase");
  expect(fix).not.toContain("on its own branch");
  expect(fix).not.toContain("protected path");
  const loom = { ...p, slug: "loom" };
  expect(taskPrompt({ project: loom, task, worktree: true, ancestors: [], siblings: [] })).toContain("put everything one ask needs there in one pull request");
  expect(taskPrompt({ project: loom, task, instructions: "review PR #35", worktree: true, ancestors: [], siblings: [] })).not.toContain("protected path");
});

test("a document past about 8,000 tokens is marked Over length in GRAPH.md and the brief", () => {
  const p = store.createProject("Size demo");
  store.createTask(p.slug, { title: "Write" });
  store.createArtifact(p.slug, { title: "Long", task: "T-001", content: `# Long\n\n## Body\n\n${"word ".repeat(7000)}\n` });
  store.writeGraph(p.slug);
  const graph = readFileSync(join(store.projectDir(p.slug), "GRAPH.md"), "utf8");
  expect(graph).toMatch(/t-001-long\.md {2}document {2}"Long" {2}~8\.\dK tokens {2}Over length/);
  const brief = taskPrompt({ project: p, task: store.readTask(p.slug, "T-001")!, worktree: true, ancestors: [], siblings: [] });
  expect(brief).toMatch(/artifacts\/t-001-long\.md {2}"Long" {2}~8\.\dK tokens {2}Over length/);
});

test("the brief points only at markdown: an HTML visual is reached through the document that links it", () => {
  const p = store.createProject("Visual demo");
  store.createTask(p.slug, { title: "Draw" });
  store.createArtifact(p.slug, { filename: "flow.html", task: "T-001", content: '<title>Flow</title><meta name="loom:task" content="T-001"><svg></svg>' });
  store.createArtifact(p.slug, { title: "Flow notes", task: "T-001", content: "# Flow notes\n\n## Summary\n\nThree steps.\n\n[[t-001-flow.html]]\n" });
  const { edges } = store.projectGraph(p.slug);
  expect(edges.some((e) => e.from === "t-001-flow-notes.md" && e.rel === "mentions" && e.to === "t-001-flow.html" && !e.missing)).toBe(true);
  const brief = taskPrompt({ project: p, task: store.readTask(p.slug, "T-001")!, worktree: true, ancestors: [], siblings: [] });
  expect(brief).toContain('artifacts/t-001-flow-notes.md  "Flow notes"');
  expect(brief).not.toContain("artifacts/t-001-flow.html");
});
