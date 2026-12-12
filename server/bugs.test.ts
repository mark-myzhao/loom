// Each test is a bug found in Loom's development, written as the property it broke and checked over
// generated inputs (docs/design/develop/pipeline.md#build-thread). A test.failing is a bug still open:
// it names its task, and turns red once the bug is fixed, to be made a plain test.

import { expect, mock, setSystemTime, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { automationPermissions, loomThreadPermissions, mergeRefusal, SHUTTLE_PERMISSIONS } from "./permissions";
import { initRuns } from "./runs";
import * as store from "./store";
import type { Snapshot, TimelineEvent } from "./types";
import { windowOf } from "./usage";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Ctx, money, reloadOnNewCode, startTelemetry, type AppCtx } from "../web/lib";

// DOMPurify needs a browser window; Settings renders no markdown, so a stub lets it render here.
mock.module("dompurify", () => ({ default: { addHook() {}, sanitize: (s: string) => s } }));
const { Settings } = await import("../web/views/RunDrawer");

// A seeded generator, so a failing case is the same on every run.
let seed = 41;
const rand = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
const pick = <T>(xs: readonly T[]) => xs[rand(xs.length)]!;
const some = <T>(xs: readonly T[]) => xs.filter(() => rand(2) === 1);

/** Claude Code's Bash(<prefix>:*) allows every command that starts with the prefix. */
const allows = (rules: string[], cmd: string) => rules.some((r) => r.startsWith("Bash(") && r.endsWith(":*)") && cmd.startsWith(r.slice(5, -3)));

const scratch = mkdtempSync(join(tmpdir(), "loom-bugs-"));
const app = join(scratch, "loom");
const loomRules = loomThreadPermissions(app, join(scratch, "loom-data")).allowedTools;

test("T-014, T-030, T-034: every read tool reaches reader runs and Threads, whatever tool lists the owner saved", () => {
  const d = store.DEFAULT_CONFIG;
  for (const t of ["WebSearch", "WebFetch", "mcp__claude_ai_Claude_Docs__read"]) {
    expect(d.reader.allowedTools).toContain(t);
    expect(d.agent.allowedTools).toContain(t);
  }
  try {
    for (let i = 0; i < 30; i++) {
      const saved = (list: string[]) => [...some(list), ...some(["Bash(make:*)", "mcp__slack__read", "Edit"])];
      const [reader, agent] = [saved(d.reader.allowedTools), saved(d.agent.allowedTools)];
      store.saveConfig({ reader: { ...d.reader, allowedTools: reader }, agent: { ...d.agent, allowedTools: agent } });
      const got = store.loadConfig();
      expect(got.reader.allowedTools).toEqual(expect.arrayContaining([...d.reader.allowedTools, ...reader]));
      expect(got.agent.allowedTools).toEqual(expect.arrayContaining([...d.agent.allowedTools, ...agent]));
    }
  } finally {
    rmSync(join(store.DATA, "config.json"), { force: true });
  }
});

test("T-014: settings Loom no longer uses drop out of config.json and state.json at the next save", () => {
  const file = (name: string) => JSON.parse(readFileSync(join(store.DATA, name), "utf8"));
  try {
    writeFileSync(join(store.DATA, "config.json"), JSON.stringify({ schedule: "daily", connectors: [], connectorGateway: "x" }));
    writeFileSync(join(store.DATA, "state.json"), JSON.stringify({ lastDailySync: "2026-11-21", connectors: [] }));
    store.saveConfig({});
    store.saveState({});
    for (const k of ["schedule", "connectors", "connectorGateway"]) expect(file("config.json")).not.toHaveProperty(k);
    expect(Object.keys(file("state.json"))).toEqual([]);
  } finally {
    rmSync(join(store.DATA, "config.json"), { force: true });
    rmSync(join(store.DATA, "state.json"), { force: true });
  }
});

const green = async (...args: string[]) => (args[1] === "view" ? JSON.stringify({ mergeable: "MERGEABLE", files: [] }) : args[1] === "checks" ? "pass\nskipping" : "");
const url = "https://github.com/o/r/pull/7";
const at = (ms: number) => new Date(Date.parse("2026-11-28T22:54:00.000Z") + ms).toISOString();
const ev = (time: string, by: string, type: string, detail = "", body = ""): TimelineEvent => ({ time, by, type, detail, body }) as TimelineEvent;

test("T-032: the merge rule counts only an approve the review run wrote strictly after it started", async () => {
  for (let i = 0; i < 50; i++) {
    const offset = rand(11) - 5;
    const by = pick(["T-1.2", "T-1.3"]);
    const log = [ev(at(-60_000), "T-1.1", "comment", "", `Opened ${url}.`), ev(at(offset), by, "review", "approve")];
    const why = await mergeRefusal(log, "T-1.2", at(0), url, green);
    expect(why).toBe(offset > 0 && by === "T-1.2" ? undefined : "the review run wrote no approve");
  }
});

test("T-032: a check that fails or answers nonsense never lets a PR merge", async () => {
  const log = [ev(at(-60_000), "T-1.1", "comment", "", `Opened ${url}.`), ev(at(1), "T-1.2", "review", "approve")];
  // gh answers undefined when it exits non-zero; `pr checks --json` says a bucket per check.
  const failures = { checks: ["fail", "pass\nfail", "pending\ncancel", "throw"], view: [undefined, "", "not json", "{}", '{"mergeable":"UNKNOWN"}', "throw"] };
  for (let i = 0; i < 40; i++) {
    const broken = pick(["checks", "view"] as const);
    const answer = pick(failures[broken]);
    const gh = async (...args: string[]) => {
      if (args[1] !== broken) return green(...args);
      if (answer === "throw") throw new Error("spawn gh ENOENT");
      return answer;
    };
    // The server turns a check that throws into a refusal; either way the PR does not merge.
    expect(await mergeRefusal(log, "T-1.2", at(0), url, gh, 0).catch(() => "threw")).toBeString();
  }
});

test("T-052: CI still running or GitHub not answering is waited out, and only a failed check refuses", async () => {
  const log = [ev(at(-60_000), "T-1.1", "comment", "", `Opened ${url}.`), ev(at(1), "T-1.2", "review", "approve")];
  for (let i = 0; i < 40; i++) {
    // What `gh pr checks` answers at each poll: pending CI, an outage or no checks yet, then how CI ended.
    const polls = [...Array.from({ length: rand(40) }, () => pick([undefined, "", "pending", "pass\npending"])), pick(["pass", "pass\nskipping", "fail", "pass\ncancel"])];
    let n = 0;
    const gh = async (...args: string[]) => (args[1] === "checks" ? polls[Math.min(n++, polls.length - 1)] : green(...args));
    const why = await mergeRefusal(log, "T-1.2", at(0), url, gh, 0);
    const end = polls.at(-1)!;
    if (/fail|cancel/.test(end)) expect(why).toStartWith(polls.length > 31 ? "its checks did not pass" : "its checks failed");
    else expect(why).toBe(polls.length > 31 ? "its checks did not pass within 30 minutes (still running, or gh could not read them)" : undefined);
  }
});

test("T-045: a Thread that rewrites its timeline keeps its number, so the review after it gets its own and may merge", async () => {
  mkdirSync(store.runsDir(), { recursive: true });
  const tasks = Array.from({ length: 30 }, (_, i) => {
    const runs = Array.from({ length: 2 + rand(3) }, (_, k) => ({
      id: `2026120305${String(i).padStart(2, "0")}${String(k).padStart(2, "0")}-t045`, createdAt: at(i * 600_000 + k * 60_000),
    }));
    for (const r of runs) writeFileSync(join(store.runsDir(), `${r.id}.json`), JSON.stringify({ ...r, kind: "task", project: "t045", taskId: `T-${i}`, status: "done" }));
    return runs;
  });
  initRuns(() => {}, { started() {}, finished() {} });
  for (const [i, runs] of tasks.entries()) {
    const id = `T-${i}`;
    const [builder, review] = [`${id}.${runs.length - 1}`, runs.at(-1)!];
    // The build Thread wrote its timeline over, keeping only some of the start events before it.
    const starts = some(runs.slice(0, -1)).map((r) => ev(r.createdAt, "shuttle", "run", `started in loom · run ${r.id}`));
    const log = [...starts, ev(at(i * 600_000), builder, "comment", "", `Opened ${url}.`),
      ev(review.createdAt, "shuttle", "run", `started in loom · run ${review.id}`), ev(at(i * 600_000 + 599_000), `${id}.${runs.length}`, "review", "approve")];
    const threads = store.threadsOf("t045", id, log);
    expect(threads.map((t) => [t.address, t.run?.id])).toEqual(runs.map((r, k) => [`${id}.${k + 1}`, r.id]));
    expect(await mergeRefusal(log, threads.at(-1)!.address, review.createdAt, url, green)).toBeUndefined();
  }
});

test("T-083: a PR that adds an ADR and edits only the amended ADR's Status line merges; any other ADR edit waits for the owner", async () => {
  const log = [ev(at(-60_000), "T-1.1", "comment", "", `Opened ${url}.`), ev(at(1), "T-1.2", "review", "approve")];
  const [added, old] = ["docs/adr/0062-new.md", "docs/adr/0031-old.md"];
  const hunk = (path: string, lines: string[]) =>
    `diff --git a/${path} b/${path}\nindex 1..2 100644\n--- a/${path}\n+++ b/${path}\n@@ -1,4 +1,4 @@\n # 0031. Old\n \n${lines.join("\n")}\n`;
  for (let i = 0; i < 40; i++) {
    const other = pick(["- Date: 2026-11-28", "-- Status: Accepted", "Never mind.", "- Implementation: Built", ""]);
    const statusOnly = rand(2) === 1;
    // Only an amended-by or superseded-by naming, last, the ADR this PR adds may merge.
    const [to, names] = pick([["Accepted; amended by 0062", true], ["Accepted; amended by 0015 and 0062", true],
      ["Superseded by 0062", true], ["Rejected", false], ["Superseded by 0061", false], ["Accepted; amended by 0062 and 0015", false]] as const);
    const lines = ["-- Status: Accepted", `+- Status: ${to}`, ...(statusOnly ? [] : [`${pick(["+", "-"])}${other}`])];
    const diff = hunk(added, ["+## Context"]) + hunk(old, lines);
    const files = [{ path: added, changeType: "ADDED" }, { path: old, changeType: pick(["MODIFIED", "MODIFIED", "RENAMED"]) }];
    const gh = async (...args: string[]) =>
      (args[1] === "diff" ? diff : args[1] === "view" ? JSON.stringify({ mergeable: "MERGEABLE", files }) : green(...args));
    const why = await mergeRefusal(log, "T-1.2", at(0), url, gh, 0);
    expect(why).toBe(statusOnly && names && files[1]!.changeType === "MODIFIED" ? undefined : `it changes protected paths: ${old}`);
  }
});

test("T-083: a Claude automation may run the shop-dojo sync's grep and gh reads, and no shell write", () => {
  const cfg = store.loadConfig().reader;
  for (const retro of [false, true]) {
    const p = automationPermissions(cfg, retro);
    expect(p.permissionMode).toBe("dontAsk");
    expect(p.disallowedTools).not.toContain("Bash");
    // The saved sync's three commands as written, but for the repository's name.
    for (const cmd of [String.raw`grep -H -E "^(source|status): " projects/shop-dojo/tasks/T-[0-9]*.md`,
      String.raw`gh issue list --repo o/r --state all --limit 400 --json number,state,stateReason,closedAt,labels --jq '.[] | "\(.number) \(.state) \(.stateReason // "-") \(.closedAt // "-" | .[0:10]) \([.labels[].name | select(startswith("spec:") or . == "roadmap" | not)] | join(","))"'`,
      String.raw`gh pr list --repo o/r --state all --limit 400 --json number,state,isDraft,body --jq '.[] | "PR \(.number) \(.state) \(if .isDraft then "draft" else "ready" end) closes \([.body | scan("(?i)(?:closes|fixes|resolves) +#([0-9]+)") | .[0]] | join(","))"'`])
      expect(allows(p.allowedTools, cmd)).toBeTrue();
    for (const cmd of ["rm -rf tasks", "gh pr merge 7", "gh api repos/o/r", "sed -i s/a/b/ x", "find . -delete", "bun run usage"])
      expect(allows(p.allowedTools, cmd)).toBe(retro && cmd === "bun run usage");
  }
});

test("T-019, T-031, ADR 0040: a Loom Thread writes inside the app root and the data folder, and nowhere else", () => {
  for (const name of ["loom-data", "data", "loomx", "other/data"]) {
    const data = join(name === "data" ? app : scratch, name);
    const { allowedTools, settings } = loomThreadPermissions(app, data);
    const roots = settings.sandbox.filesystem.allowWrite;
    expect(allowedTools.filter((r) => /^(Edit|Write)\(/.test(r))).toEqual(roots.map((r) => `Edit(/${r}/**)`));
    const writable = (p: string) => roots.some((r) => p.startsWith(`${r}/`));
    for (let i = 0; i < 20; i++) {
      const p = join(pick([app, data, scratch, `${app}x`, `${data}x`, "/etc", tmpdir()]), pick(["a.md", "x/b.ts", "tasks/T-001.log.md"]));
      expect(writable(p)).toBe(p.startsWith(`${app}/`) || p.startsWith(`${data}/`));
    }
    for (const v of Object.values(settings.env).filter((v) => v.startsWith("/"))) expect(v.startsWith(`${app}/`)).toBe(true);
  }
});

test("T-031, T-034: a Loom Thread's sandbox lets gh reach GitHub and fetch a CI log", () => {
  const { sandbox } = loomThreadPermissions(app, join(scratch, "loom-data")).settings;
  expect(sandbox.enableWeakerNetworkIsolation).toBe(true);
  expect(sandbox.network.allowedDomains).toEqual(expect.arrayContaining(["github.com", "api.github.com", "*.githubusercontent.com"]));
  for (const cmd of ["gh run view 1 --log", "gh run list", "gh help", "gh pr view 3"]) expect(allows(loomRules, cmd)).toBe(true);
});

test("T-033, T-034: the Shuttle reads GitHub and cannot write to it", () => {
  const rules = SHUTTLE_PERMISSIONS.allowedTools;
  for (let i = 0; i < 30; i++) {
    const [read, write] = [pick(["pr view", "pr list", "pr checks", "pr diff", "run view", "run list", "repo view"]), pick(["pr merge", "pr create", "pr comment", "pr close", "api", "repo delete", "workflow run", "release create"])];
    const arg = pick(["", " 35", ` ${url}`, " --json state"]);
    expect([allows(rules, `gh ${read}${arg}`), allows(rules, `gh ${write}${arg}`)]).toEqual([true, false]);
  }
});

test("T-034: a Loom Thread runs git reads in either folder with -C, but no git write there or elsewhere", () => {
  const data = join(scratch, "loom-data");
  for (let i = 0; i < 40; i++) {
    const dir = pick([app, data]);
    const read = pick(["status", "log --oneline", "diff", "show HEAD", "rev-parse HEAD", "ls-files"]);
    const write = pick(["commit -m x", "push origin x", "add .", "reset --hard", "checkout main", "stash pop"]);
    expect(allows(loomRules, `git -C ${dir} ${read}`)).toBe(true);
    expect(allows(loomRules, `git -C ${dir} ${write}`)).toBe(false);
    expect(allows(loomRules, `git -C ${pick(["/tmp", `${dir}/..`, scratch])} ${read}`)).toBe(false);
  }
});

// Every allowed command runs worktree code a Thread can edit (scripts/e2e.ts, server/, package.json),
// so an excluded one would run the edit outside the sandbox.
test("T-047: no command a Loom Thread may run leaves the sandbox", () => {
  for (const name of ["loom-data", "data"]) {
    const { settings } = loomThreadPermissions(app, join(name === "data" ? app : scratch, name));
    expect([settings.sandbox.enabled, settings.sandbox.allowUnsandboxedCommands]).toEqual([true, false]);
    expect("excludedCommands" in settings.sandbox).toBe(false);
  }
  for (const cmd of ["bun run e2e", "bun run e2e create-task --budget 1", "bun test"]) expect(allows(loomRules, cmd)).toBe(true);
});

test("T-032, T-034: a Loom Thread can finish or abort every rebase and merge it can start", () => {
  for (const cmd of ["git rebase origin/main", "git rebase --continue", "git rebase --skip", "git rebase --abort", "git merge origin/main", "git merge --abort"])
    expect(allows(loomRules, cmd)).toBe(true);
});

test("T-034: a Loom Thread runs the reads and worktree writes the retro of 2026-12-07 saw refused, and no stash pop, drop or other git -c", () => {
  for (let i = 0; i < 30; i++) {
    const ok = pick(["git ls-tree --name-only origin/main docs/adr/", "git checkout -b t-1", "git stash push -m t-1 server/index.ts",
      "git stash apply 3f2a", "git -c core.editor=true rebase --continue", "sed -i '' -e 's/a/b/' x.ts", "awk \"NR==64\" x.md",
      "perl -0pi -e 's{a}{b}' x.ts", "bun run --silent typecheck", `tee -a ${join(scratch, "loom-data", "T-1.log.md")}`]);
    const no = pick(["git stash pop", "git stash drop", "git stash clear", "git -c core.sshCommand=sh fetch origin", "perl -e 'x'", "bun run --silent x", "rm x"]);
    expect([allows(loomRules, ok), allows(loomRules, no)]).toEqual([true, false]);
  }
});

test.failing("T-037 (open): a Loom Thread's force push is refused in every argument order, and --force-with-lease is allowed", () => {
  expect(allows(loomRules, "git push --force-with-lease origin t-1")).toBe(true);
  for (let i = 0; i < 30; i++) {
    const words = [pick(["--force", "-f"]), "origin", "t-1", ...some(["-u"])].sort(() => rand(3) - 1);
    expect(allows(loomRules, `git push ${words.join(" ")}`)).toBe(false);
    expect(allows(loomRules, `git push ${pick(["", "-u "])}origin +t-1`)).toBe(false);
  }
});

test.failing("T-038 (open): no command on a Loom Thread's safe list starts another program", () => {
  for (const cmd of ["git grep -Osh x", "git grep --open-files-in-pager=sh x", `git -C ${app} grep -Osh x`]) expect(allows(loomRules, cmd)).toBe(false);
});

test.failing("T-038 (open): saving Settings writes only what the owner set, so a tool Loom later drops from its defaults is gone", () => {
  try {
    store.saveConfig({ ownerName: "Ada" });
    const saved = JSON.parse(readFileSync(join(store.DATA, "config.json"), "utf8"));
    expect(saved.reader?.allowedTools ?? []).not.toContain("WebSearch");
  } finally {
    rmSync(join(store.DATA, "config.json"), { force: true });
  }
});

test("T-044: Settings offers every Claude automation as the charter's retro, and shows the one saved", () => {
  for (let i = 0; i < 30; i++) {
    const automations = Array.from({ length: 1 + rand(5) }, (_, n) =>
      ({ id: `a${n}`, name: `Automation ${n}`, kind: pick(["claude", "command"] as const), run: "x", time: "", enabled: true }));
    const claude = automations.filter((a) => a.kind === "claude").map((a) => a.id);
    const retro = pick([undefined, ...claude]);
    const config = { ...store.DEFAULT_CONFIG, charter: { project: "loom", dailyUsd: 25, threads: 2, retro } };
    const snap = { config, automations, dataDir: "", charterSpent: 0 } as unknown as Snapshot;
    const html = renderToStaticMarkup(createElement(Ctx.Provider, { value: { snap } as AppCtx }, createElement(Settings, { onClose: () => {} })));
    const options = [...html.matchAll(/<option[^>]*>/g)].map(([tag]) => ({ value: tag.match(/value="([^"]*)"/)![1], selected: tag.includes("selected") }));
    expect(options.map((o) => o.value)).toEqual(["", ...claude]);
    expect(options.find((o) => o.selected)?.value).toBe(retro ?? "");
  }
});

test("T-058: Settings shows today's charter spend and the budget and Thread limit the owner set", () => {
  for (let i = 0; i < 30; i++) {
    const charter = { project: "loom", dailyUsd: rand(100), threads: rand(9) };
    const charterSpent = rand(10_000) / 100;
    const snap = { config: { ...store.DEFAULT_CONFIG, charter }, automations: [], dataDir: "", charterSpent } as unknown as Snapshot;
    const html = renderToStaticMarkup(createElement(Ctx.Provider, { value: { snap } as AppCtx }, createElement(Settings, { onClose: () => {} })));
    expect(html).toContain(`${money(charterSpent)} spent today on loom`);
    const numbers = [...html.matchAll(/<input type="number"[^>]*value="([^"]*)"/g)].map((m) => Number(m[1]));
    expect(numbers.slice(-2)).toEqual([charter.dailyUsd, charter.threads]);
  }
});

test("T-072: a page view's ms counts only visible time, at most 5 minutes after each input", async () => {
  // A fake page: listeners by event name, a hash, a hidden flag and a clock the steps move.
  const on: Record<string, (() => void)[]> = {};
  const listen = (e: string, f: () => void) => (on[e] ??= []).push(f);
  const fire = (e: string) => on[e]?.forEach((f) => f());
  const doc = { hidden: false, addEventListener: listen };
  const loc = { hash: "#/" };
  let sent = "";
  Object.assign(globalThis, { window: { addEventListener: listen }, document: doc, location: loc, navigator: { sendBeacon: async (_: string, b: Blob) => (sent = await b.text()) } });
  const interval = globalThis.setInterval;
  globalThis.setInterval = (() => 0) as unknown as typeof setInterval;
  let now = Date.parse("2026-12-08T00:00:00Z");
  setSystemTime(new Date(now));
  startTelemetry();
  globalThis.setInterval = interval;

  const IDLE = 5 * 60_000;
  const want: { visible: number; cap: number }[] = [];
  let visible = 0, cap = IDLE; // This view's visible time, and IDLE for each input or reveal in it.
  const step = (ms: number, e: "pointermove" | "keydown" | "hide" | "show" | "go") => {
    if (!doc.hidden) visible += ms;
    setSystemTime(new Date((now += ms)));
    if (e === "hide" || e === "show") {
      doc.hidden = e === "hide";
      fire("visibilitychange");
      cap += IDLE;
    } else if (e === "go") {
      want.push({ visible, cap });
      visible = 0, cap = IDLE;
      loc.hash = `#/p/loom/T-${want.length}`;
      fire("hashchange");
    } else {
      fire(e);
      cap += IDLE;
    }
  };
  // The case the retro found: two minutes in use, then an hour hidden, logs the two minutes.
  step(120_000, "keydown"), step(0, "hide"), step(3_600_000, "show"), step(0, "go");
  for (let i = 0; i < 400; i++) step(rand(20) * 60_000, pick(["pointermove", "keydown", "hide", "show", "go"] as const));
  fire("pagehide");
  await Bun.sleep(0);
  const views = (JSON.parse(sent).events as { ev: string; ms?: number }[]).filter((e) => e.ev === "view" && e.ms !== undefined);
  setSystemTime();
  for (const g of ["window", "document", "location", "navigator"]) delete (globalThis as any)[g];

  expect(views[0]!.ms).toBe(120_000);
  expect(views.length).toBe(want.length);
  views.forEach((v, i) => expect(v.ms!).toBeLessThanOrEqual(Math.min(want[i]!.visible, want[i]!.cap)));
});

test("T-076: an open tab reloads at its first route change after Loom runs other code than it loaded with, and only then", () => {
  // A fake page: hashchange listeners, a hash, and a reload that counts.
  const on: (() => void)[] = [];
  let reloads = 0;
  const loc = { hash: "#/", reload: () => reloads++ };
  Object.assign(globalThis, { window: { addEventListener: (_: string, f: () => void) => on.push(f) }, location: loc });
  const seeCommit = reloadOnNewCode();

  const loaded = pick(["a1", "b2"]);
  let running = loaded, want = 0;
  seeCommit(loaded);
  for (let i = 0; i < 300; i++) {
    const step = pick(["snapshot", "restart", "go", "drawer"] as const);
    if (step === "snapshot") seeCommit(running);
    else if (step === "restart") seeCommit((running = pick(["a1", "b2", "c3"])));
    else {
      // A drawer changes only the hash's query, which is not a route change.
      loc.hash = step === "go" ? `#/p/loom/T-${i}` : `${loc.hash.split("?")[0]}?run=${i}`;
      if (step === "go" && running !== loaded) want++;
      on.forEach((f) => f());
    }
    expect(reloads).toBe(want);
  }
  for (const g of ["window", "location"]) delete (globalThis as any)[g];
});

test("T-084: a report given a start time counts every run since it, however late the retro runs", () => {
  const minute = 60000, start = Date.UTC(2026, 11, 10, 16, 0);
  for (let i = 0; i < 200; i++) {
    const now = start + rand(10 * 24 * 60) * minute;
    const runs = Array.from({ length: 20 }, () => new Date(start + (rand(4 * 24 * 60) - 2 * 24 * 60) * minute).toISOString());
    const arg = pick(["2026-12-10T16:00Z", "2026-12-10T16:00:00.000Z", "2026-12-10T16:00:00Z"]);
    const { since } = windowOf(arg, now);
    expect(runs.filter((at) => at >= since)).toEqual(runs.filter((at) => Date.parse(at) >= start));
  }
  expect(windowOf("0").since).toBe("");
  expect(() => windowOf("yesterday")).toThrow();
});

test("T-058: a Loom Thread may not write config.json, which holds the charter", () => {
  for (const data of [join(app, "data"), join(scratch, "loom-data")]) {
    const { settings } = loomThreadPermissions(app, data);
    expect(settings.permissions.deny).toEqual([`Edit(/${join(data, "config.json")})`]);
  }
});
