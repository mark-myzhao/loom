import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { projectAt, projectContext } from "./context";
import * as store from "./store";

const scratch = () => realpathSync(mkdtempSync(join(tmpdir(), "loom-repo-")));

test("a directory finds its project: inside the codebase, in a worktree elsewhere, and the deepest of two", () => {
  store.initStorage();
  const repo = scratch();
  const git = (...args: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repo });
  git("init", "-q");
  git("commit", "-q", "--allow-empty", "-m", "first");
  const elsewhere = join(scratch(), "tree");
  git("worktree", "add", "-q", elsewhere);
  mkdirSync(join(repo, "packages", "app"), { recursive: true });

  const outer = store.createProject("Outer").slug;
  const inner = store.createProject("Inner").slug;
  store.addRepo(outer, repo);
  store.addRepo(inner, join(repo, "packages", "app"));
  expect(projectAt(repo)).toBe(outer);
  expect(projectAt(join(repo, "packages"))).toBe(outer);
  expect(projectAt(join(repo, "packages", "app"))).toBe(inner);
  expect(projectAt(elsewhere)).toBe(outer);
  expect(projectAt(store.projectDir(inner))).toBe(inner);
  expect(projectAt(`${repo}-other`)).not.toBe(outer);
  expect(projectAt("/")).toBeUndefined();
});

test("the context holds the instructions whole, open tasks only, and as much memory as fits a hook's output", () => {
  const { slug } = store.createProject("Context demo");
  store.patchProject(slug, { summary: "Halfway to the first release." });
  const rules = `Start from main. ${"x".repeat(3_900)} Ask before a release.`;
  store.writeInstructions(slug, rules);
  store.createTask(slug, { title: "Ship it" });
  store.createTask(slug, { title: "Old work", status: "done" });
  store.saveMemory(slug, undefined, { name: "owner-reviews", description: "The owner reviews every change.", type: "decision" });
  const text = projectContext(slug);
  expect(text).toContain(rules);
  expect(text).toContain("Halfway to the first release.");
  expect(text).toContain("- T-001 todo p2 Ship it");
  expect(text).not.toContain("Old work");
  expect(text).toEndWith("- owner-reviews: The owner reviews every change.");

  for (let i = 0; i < 100; i++) store.saveMemory(slug, undefined, { name: `fact-${i}`, description: "A fact long enough to fill the index. ".repeat(4), type: "note" });
  const full = projectContext(slug);
  expect(full.length).toBeLessThan(10_000);
  expect(full).toContain(rules);
  expect(full).toEndWith("- and more in memory/MEMORY.md");
  expect(() => store.writeInstructions(slug, "x".repeat(4_001))).toThrow("at most 4000 characters");
});
