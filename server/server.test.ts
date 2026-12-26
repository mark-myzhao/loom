// Runs the real server on a scratch data directory, with a stand-in for the claude binary.

import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runSpans } from "./usage";

const data = mkdtempSync(join(tmpdir(), "loom-test-"));
// Every agent run that can write files is denied config.json, which holds the charter (T-058).
const configDenied = (dir = data) => ({ permissions: { deny: [`Edit(/${join(dir, "config.json")})`] } });
const port = 4500 + Math.floor(Math.random() * 400);
const base = `http://127.0.0.1:${port}/api`;
// Answers each input message with a result, as Claude Code does with stream-json input, and logs
// what it was sent. "SLOW" in a message holds the answer for a second, "SLOWER" for four; "MARK" sets the task to review;
// "OVERLOAD" answers with the API's 529; "LIMIT", and the carry-on after a 529, with the usage limit,
// which reset a minute ago, so the run waits no time; "LONGLIMIT" makes it wait five seconds.
const fakeClaude = join(data, "fake-claude.sh");
const sent = join(data, "fake-claude.log");
const taskFile = join(data, "projects", "notes-demo", "tasks", "T-001.md");
writeFileSync(fakeClaude, `#!/bin/sh
printf '%s\\n' "$*" >> "${sent}.args"
echo '{"type":"system","subtype":"init","session_id":"s-1","cwd":"'"$PWD"'"}'
while read -r line; do
  printf '%s\\n' "$line" >> "${sent}"
  case "$line" in *SLOW*) sleep 1;; esac
  case "$line" in *SLOWER*) sleep 3;; esac
  case "$line" in *MARK*) sed -i.bak 's/^status: .*/status: review/' "${taskFile}";; esac
  case "$line" in *OVERLOAD*) echo '{"type":"result","result":"API Error: 529 Overloaded.","is_error":true,"api_error_status":529}'; continue;; esac
  case "$line" in *LONGLIMIT*) reset=$(( $(date +%s) - 55 ));; *) reset=$(( $(date +%s) - 60 ));; esac
  case "$line" in *LIMIT*|*"API was overloaded"*)
    echo '{"type":"rate_limit_event","rate_limit_info":{"status":"rejected","resetsAt":'$reset'}}'
    echo '{"type":"result","result":"You have hit your 5-hour limit","is_error":true,"api_error_status":429,"api_error":"usage_limit_reached"}'; continue;; esac
  echo '{"type":"result","result":"Noted.","is_error":false}'
done
`);
chmodSync(fakeClaude, 0o755);
// A stand-in for gh on the server's PATH. Each test uses PR numbers no other test uses, so what gh
// was asked about them is that test's own. PRs 1 and 41-44 are merged into main, PR 2 closed, PRs 4
// and 5 merged into a stacked branch, 33-35 and 37 open and conflicting with main (35's and 37's last
// commit after any rebase, the others' before), any other open and clean; PR 8's head is the branch
// "elsewhere", 44 is merged, any other's head is "build"; the open PRs add docs/adr/0002.
// For the merge rule, PR 11's checks are red, 12 conflicts,
// 13, 31, 32, 36 and 39 change a protected file, 14 an ADR already on main, 32 takes a second to merge,
// 39's merge finds the minute check already recorded it on its task,
// 19 answers with what is not JSON, 20's checks fail to read once and then are green; any other PR is
// green, clean, adds an ADR and merges. Every PR's head is HEAD, but 21's moves to MOVED after its
// first read, so its merge fails, and 25's fails to read three times; a merge not pinned to HEAD fails.
const ghLog = join(data, "gh.log");
const HEAD = "a".repeat(40);
const MOVED = "b".repeat(40);
const files = (path: string, changeType: string) => JSON.stringify({ mergeable: "MERGEABLE", files: [{ path, changeType }] });
mkdirSync(join(data, "bin"));
writeFileSync(join(data, "bin", "gh"), `#!/bin/sh
printf '%s\\n' "$*" >> "${ghLog}"
case "$*" in
  "pr view "*/pull/1" --json state,baseRefName"*|"pr view "*/pull/4[1-4]" --json state,baseRefName"*) echo MERGED main UNKNOWN;;
  "pr view "*/pull/2" --json state,baseRefName"*) echo CLOSED main UNKNOWN;;
  "pr view "*/pull/[45]" --json state,baseRefName"*) echo MERGED t-001-stack UNKNOWN;;
  "pr view "*/pull/3[34]" --json state,baseRefName"*) echo OPEN main CONFLICTING 2000-01-01T00:00:00Z;;
  "pr view "*/pull/3[578]" --json state,baseRefName"*) echo OPEN main CONFLICTING 2999-01-01T00:00:00Z;;
  "pr view 7 --json state,headRefName") echo '{"state":"OPEN","headRefName":"fix-me"}';;
  "pr view "*/pull/44" --json state,headRefName") echo '{"state":"MERGED","headRefName":"build"}';;
  "pr view "*/pull/8" --json state,headRefName") echo '{"state":"OPEN","headRefName":"elsewhere"}';;
  "pr view "*" --json state,headRefName") echo '{"state":"OPEN","headRefName":"build"}';;
  "pr view "*" --json state,baseRefName"*) echo OPEN main MERGEABLE;;
  "pr checks "*/pull/11" "*) echo fail;;
  "pr checks "*/pull/20" "*) [ -e "${ghLog}.20" ] || { touch "${ghLog}.20"; exit 1; }; echo pass;;
  "pr checks "*) echo pass;;
  "pr view "*/pull/12" --json mergeable,files") echo '{"mergeable":"CONFLICTING","files":[]}';;
  "pr view "*/pull/13" --json mergeable,files"|"pr view "*/pull/3[1269]" --json mergeable,files") echo '${files("server/permissions.ts", "MODIFIED")}';;
  "pr view "*/pull/14" --json mergeable,files") echo '${files("docs/adr/0001-first.md", "MODIFIED")}';;
  "pr view "*/pull/19" --json mergeable,files") echo 'not json';;
  "pr view "*" --json mergeable,files") echo '${files("docs/adr/0040-new.md", "ADDED")}';;
  "pr view "*/pull/21" --json headRefOid -q .headRefOid") [ -e "${ghLog}.21" ] && echo ${MOVED} || { touch "${ghLog}.21"; echo ${HEAD}; };;
  "pr view "*/pull/25" --json headRefOid -q .headRefOid") echo x >> "${ghLog}.25"; [ $(wc -l < "${ghLog}.25") -gt 3 ] && echo ${HEAD} || exit 1;;
  "pr view "*" --json headRefOid -q .headRefOid") echo ${HEAD};;
  "pr merge "*/pull/21" "*) exit 1;;
  "pr merge "*/pull/32" --squash --delete-branch --match-head-commit ${HEAD}") sleep 1;;
  "pr merge "*/pull/39" --squash --delete-branch --match-head-commit ${HEAD}")
    printf '\\n<!-- event: %s | loom | comment -->\\nMerged: https://github.com/o/r/pull/39.\\n' "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)" >> "$(grep -l pull/39 "${data}"/projects/loom/tasks/*.log.md)";;
  "pr merge "*" --squash --delete-branch --match-head-commit ${HEAD}") exit 0;;
  "pr list --state open --json files "*) echo docs/adr/0002-open.md;;
  *) exit 1;;
esac
`);
chmodSync(join(data, "bin", "gh"), 0o755);
writeFileSync(join(data, "config.json"), JSON.stringify({ claudeBin: fakeClaude }));

let server: ReturnType<typeof Bun.spawn> | undefined;
async function start(dataDir = data, supervisor = "test") {
  server = Bun.spawn(["bun", join(import.meta.dir, "index.ts")], {
    env: { ...process.env, PORT: String(port), DASH_DATA_DIR: dataDir, LOOM_CHECKOUT: join(data, "checkout"), LOOM_SUPERVISOR: supervisor, PATH: `${join(data, "bin")}:${process.env.PATH}` }, stdout: "ignore", stderr: "inherit",
  });
  for (let i = 0; i < 100; i++) {
    // Not /state, which sees merges itself, so a test can tell the minute timer did it (T-065).
    if (await fetch(`${base}/config`).then((r) => r.ok, () => false)) return;
    await Bun.sleep(50);
  }
  throw new Error("the server did not start");
}
async function stop() {
  server?.kill();
  await server?.exited;
}
// Started here, not in the first test, so `bun test -t <name>` can run any one test alone (T-057).
// The Loom project too, which review() and the restart tests use.
beforeAll(async () => {
  await start();
  await call("POST", "/projects", { name: "Loom" });
});
// Each test ends with the server quiet: no run live, and none ended in the last second, when the review
// or Shuttle wake its end starts appears. So no Thread or wake of one test reaches the next, and the
// tests pass in any order (`bun test --randomize`). The charter ends with the test that set it.
afterEach(async () => {
  const runs = join(data, "runs");
  for (let i = 0; ; i++) {
    const metas = readdirSync(runs).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(runs, f), "utf8")));
    const ended = Math.max(0, ...metas.map((m) => Date.parse(m.endedAt ?? "") || 0));
    if (!metas.some((m) => m.status === "queued" || m.status === "running") && Date.now() - ended > 1000) break;
    if (i === 1000) throw new Error("the server did not go quiet");
    await Bun.sleep(50);
  }
  const { token } = (await (await fetch(`${base}/owner`, { headers: { "Sec-Fetch-Site": "same-origin" } })).json()) as any;
  await call("PUT", "/config", { charter: null }, token);
}, 60_000);
afterAll(async () => {
  await stop();
  rmSync(data, { recursive: true, force: true });
});

const call = async (method: string, path: string, body?: unknown, owner = "") =>
  (await fetch(`${base}${path}`, {
    method, headers: { "Content-Type": "application/json", "X-Loom-Owner": owner }, body: body === undefined ? undefined : JSON.stringify(body),
  })).json() as Promise<any>;

async function until(runId: string, status: string) {
  for (let i = 0; i < 200 && (await call("GET", `/runs/${runId}`)).status !== status; i++) await Bun.sleep(50);
}

/** A run's transcript, waiting for its first line, which is written just after the run starts. */
async function transcript(runId: string) {
  const file = join(data, "runs", `${runId}.jsonl`);
  for (let i = 0; i < 100 && !existsSync(file); i++) await Bun.sleep(20);
  return readFileSync(file, "utf8");
}

async function say(text: string): Promise<string> {
  const run = await call("POST", "/shuttle", { text });
  await until(run.id, "done");
  return run.id;
}

test("a message within the hour resumes the Shuttle; one after it starts fresh with the hand-over", async () => {
  const p = await call("POST", "/projects", { name: "Demo" });
  // First on the board, whatever other tests left on it; and a session of this test's own.
  await call("POST", `/projects/${p.slug}/tasks`, { title: "Review the draft", status: "review", priority: "p0" });
  const { id: first } = await call("POST", "/shuttle", { text: "file the draft", fresh: true });
  await until(first, "done");
  expect(await say("and remind me tomorrow")).toBe(first);

  // An idle hour passes.
  await stop();
  const metaFile = join(data, "runs", `${first}.json`);
  const meta = JSON.parse(readFileSync(metaFile, "utf8"));
  meta.endedAt = new Date(Date.now() - 2 * 3600_000).toISOString();
  writeFileSync(metaFile, JSON.stringify(meta));
  await start();

  const next = await say("what needs me?");
  expect(next).not.toBe(first);
  const prompt = JSON.parse(readFileSync(join(data, "runs", `${next}.jsonl`), "utf8").split("\n")[0]!).text as string;
  expect(prompt).toStartWith("Loom: ");
  expect(prompt).toContain(`T-001 ${p.slug} "Review the draft" · review`);
  expect(prompt).toContain("  me: and remind me tomorrow");
  expect(prompt).toContain("  Shuttle: Noted.");
  expect(prompt).toEndWith("\n---\nwhat needs me?");
  expect(readFileSync(join(data, "SESSIONS.md"), "utf8")).toContain(`"file the draft"  wrote nothing`);
}, 30_000);

test("a note reaches a running Thread; only the owner's note wakes an ended one", async () => {
  const repo = mkdtempSync(join(tmpdir(), "loom-repo-"));
  const p = await call("POST", "/projects", { name: "Notes demo" });
  await call("POST", `/projects/${p.slug}/tasks`, { title: "Port it", body: "## Context\nSLOW\n" });
  const tasks = `/projects/${p.slug}/tasks/T-001`;
  expect((await call("GET", `/projects/${p.slug}/tasks/T-000`)).children.map((t: any) => t.id)).toEqual(["T-001"]);

  expect((await call("POST", `${tasks}/delegate`, { repoPath: repo })).error).toBe("the Shuttle starts a Thread only while answering the owner");
  const browser = await fetch(`${base}/owner`, { headers: { "Sec-Fetch-Site": "same-origin" } });
  const { token } = (await browser.json()) as any;
  expect((await fetch(`${base}/owner`)).status).toBe(403);

  const run = await call("POST", `${tasks}/delegate`, { repoPath: repo }, token);
  await until(run.id, "running");
  expect((await call("POST", `${tasks}/note`, { text: "skip Windows" }, token)).delivered).toBe(1);
  await until(run.id, "done");
  expect(readFileSync(sent, "utf8")).toContain("Note from the owner: skip Windows");

  // Ended: an agent's note is recorded and starts nothing; the owner's resumes the warm Thread.
  expect((await call("POST", `${tasks}/note`, { text: "FYI the API moved" })).delivered).toBe(0);
  expect((await call("GET", `/runs/${run.id}`)).status).toBe("done");
  const resumed = await call("POST", `${tasks}/note`, { text: "MARK it for review" }, token);
  expect(resumed.run.id).toBe(run.id);
  await until(run.id, "done");
  await Bun.sleep(100);

  const log = readFileSync(join(data, "projects", p.slug, "tasks", "T-001.log.md"), "utf8");
  expect(log).toContain("| me | note -->\nskip Windows");
  expect(log).toContain("| agent | note -->\nFYI the API moved");
  expect(log).toMatch(/\| T-001\.1 \| status \| in-progress -> review/);
  expect(log).toMatch(/\| T-001\.1 \| run \| done · run /);
  expect(existsSync(join(data, "projects", p.slug, "GRAPH.md"))).toBe(true);

  // The Thread asks; the board shows it first, and the owner's answer clears it.
  appendFileSync(join(data, "projects", p.slug, "tasks", "T-001.log.md"), `\n<!-- event: ${new Date().toISOString()} | T-001.1 | question -->\nKeep the old route?\n`);
  const asks = (await call("GET", "/state")).board.find((r: any) => r.project === p.slug && r.taskId === "T-001");
  expect(asks).toMatchObject({ address: "T-001.1", state: "asks", detail: "Keep the old route?" });
  await call("POST", `${tasks}/note`, { text: "Yes, keep it", thread: "T-001.1" }, token);
  await until(run.id, "done");
  expect((await call("GET", "/state")).board.find((r: any) => r.project === p.slug && r.taskId === "T-001")).toMatchObject({ address: "T-001.1", state: "review" });

  // Blocked needs a comment; Unblock returns a task with no Thread to todo.
  expect((await call("POST", `/projects/${p.slug}/tasks`, { title: "Wait", status: "blocked" })).error).toContain("needs a comment");
  const wait = await call("POST", `/projects/${p.slug}/tasks`, { title: "Wait", status: "blocked", comment: "Dana approves the API" });
  expect((await call("GET", "/state")).board.find((r: any) => r.taskId === wait.id && r.project === p.slug))
    .toMatchObject({ group: "Waiting on human", state: "blocked", detail: "Dana approves the API" });
  expect((await call("POST", `/projects/${p.slug}/tasks/${wait.id}/unblock`, {}, token)).status).toBe("todo");

  // On a task its Thread blocked, Unblock is Continue: in-progress, and the owner's note resumes the Thread.
  writeFileSync(taskFile, readFileSync(taskFile, "utf8").replace(/^status: .*$/m, "status: blocked"));
  appendFileSync(join(data, "projects", p.slug, "tasks", "T-001.log.md"), `\n<!-- event: ${new Date().toISOString()} | T-001.1 | status | review -> blocked -->\n`);
  expect((await call("POST", `${tasks}/unblock`, { text: "Dana said yes" }, token)).run.id).toBe(run.id);
  await until(run.id, "done");
  expect(readFileSync(taskFile, "utf8")).toContain("status: in-progress");

  // The task page sends a comment without @loom as a comment: recorded, status alone, no Thread.
  writeFileSync(taskFile, readFileSync(taskFile, "utf8").replace(/^status: .*$/m, "status: done"));
  await call("POST", `${tasks}/comments`, { text: "not going to implement this" }, token);
  expect((await call("GET", `/runs/${run.id}`)).status).toBe("done");
  expect(readFileSync(taskFile, "utf8")).toContain("status: done");
  expect(readFileSync(join(data, "projects", p.slug, "tasks", "T-001.log.md"), "utf8")).toContain("| me | comment -->\nnot going to implement this");
}, 30_000);

test("a pin is one line of the document's metadata, counted on the project, and leaves its modified time alone", async () => {
  const { slug } = await call("POST", "/projects", { name: "Pin demo" });
  const md = await call("POST", `/projects/${slug}/artifacts`, { title: "Plan" });
  const html = await call("POST", `/projects/${slug}/artifacts`, { filename: "map.html", content: "<html><head><title>Map</title></head><body></body></html>" });
  for (const a of [md, html]) {
    const on = await call("PATCH", `/projects/${slug}/artifacts/${a.name}`, { pinned: true });
    expect(on).toMatchObject({ pinned: true, title: a.title, modifiedAt: a.modifiedAt });
    const off = await call("PATCH", `/projects/${slug}/artifacts/${a.name}`, { pinned: false });
    expect(off.pinned).toBeUndefined();
    expect(off.content).toBe(a.content);
  }
  const project = (await call("GET", "/state")).projects.find((p: any) => p.slug === slug);
  expect(project).toMatchObject({ artifacts: 2, memory: 0 });
});

test("T-061: a pin made from the dashboard is in the file and in the list the project page reads, and unpinning takes both away", async () => {
  const { slug } = await call("POST", "/projects", { name: "Pin at hand" });
  const a = await call("POST", `/projects/${slug}/artifacts`, { title: "Runbook" });
  const file = join(data, "projects", slug, "artifacts", a.name);
  const listed = async () => (await call("GET", `/projects/${slug}/artifacts`)).find((x: any) => x.name === a.name);
  await call("PATCH", `/projects/${slug}/artifacts/${a.name}`, { pinned: true });
  expect(readFileSync(file, "utf8")).toMatch(/^---\npinned: true\n/);
  expect((await listed()).pinned).toBe(true);
  await call("PATCH", `/projects/${slug}/artifacts/${a.name}`, { pinned: false });
  expect(readFileSync(file, "utf8")).not.toContain("pinned");
  expect((await listed()).pinned).toBeUndefined();
});

test("telemetry logs writes with who made them, runs, and the dashboard's views, outside the snapshots", async () => {
  const p = await call("POST", "/projects", { name: "Watched" });
  const note = `/projects/${p.slug}/tasks/T-001/note`;
  await call("POST", `/projects/${p.slug}/tasks`, { title: "Count it" });
  const { token } = (await (await fetch(`${base}/owner`, { headers: { "Sec-Fetch-Site": "same-origin" } })).json()) as any;
  await until((await call("POST", `/projects/${p.slug}/tasks/T-001/delegate`, { repoPath: mkdtempSync(join(tmpdir(), "loom-repo-")) }, token)).id, "done");
  await call("POST", note, { text: "a private remark" });
  await until((await call("POST", note, { text: "a private remark" }, token)).run.id, "done");
  await call("POST", "/telemetry", { events: [{ ev: "view", tab: "t1", route: "#/usage" }, { ev: "api", path: "/forged" }] });
  await Bun.sleep(100);
  const log: any[] = await call("GET", "/telemetry");
  expect(log.filter((e) => e.src === "web")).toMatchObject([{ ev: "view", route: "#/usage" }]);
  expect(log.find((e) => e.path === "/forged")).toBeUndefined();
  expect(log).toContainEqual(expect.objectContaining({ ev: "api", method: "POST", path: `/api${note}`, actor: "owner", status: 200 }));
  expect(log).toContainEqual(expect.objectContaining({ ev: "api", path: `/api${note}`, actor: "agent" }));
  expect(log).toContainEqual(expect.objectContaining({ ev: "run.end", kind: "task", project: p.slug, taskId: "T-001", status: "done" }));
  expect(log.some((e) => JSON.stringify(e).includes("private remark"))).toBe(false);
  expect(readFileSync(join(data, ".gitignore"), "utf8")).toContain("telemetry/");
});

test("while answering the owner, the Shuttle starts a Thread, signed by it, in the project's directory when it has no codebase", async () => {
  const p = await call("POST", "/projects", { name: "Survey" });
  const t = await call("POST", `/projects/${p.slug}/tasks`, { title: "Survey base models" });
  const shuttle = await call("POST", "/shuttle", { text: "SLOW start a Thread on the survey" });
  await until(shuttle.id, "running");
  const run = await call("POST", `/projects/${p.slug}/tasks/${t.id}/delegate`, { instructions: "survey" });
  expect(run.spec.cwd).toBe(join(data, "projects", p.slug));
  await until(run.id, "done");
  await until(shuttle.id, "done");
  const { timeline } = await call("GET", `/projects/${p.slug}/tasks/${t.id}`);
  expect(timeline.find((e: any) => e.type === "run" && e.detail.startsWith("started"))?.by).toBe("shuttle");
});

test("a Thread on Loom itself writes only inside Loom, runs only safe Bash, and is sandboxed", async () => {
  const app = join(import.meta.dir, "..");
  const t = await call("POST", "/projects/loom/tasks", { title: "Fix a bug" });
  const { token } = (await (await fetch(`${base}/owner`, { headers: { "Sec-Fetch-Site": "same-origin" } })).json()) as any;
  const { spec, id } = await call("POST", `/projects/loom/tasks/${t.id}/delegate`, { repoPath: mkdtempSync(join(tmpdir(), "loom-repo-")) }, token);
  await until(id, "done");

  expect(spec.permissionMode).toBe("dontAsk");
  // The data directory lies outside the app root here, so it is named too.
  // Reads are open; writes only by path.
  expect(spec.allowedTools.filter((r: string) => /^(Write|Edit)/.test(r))).toEqual([`Edit(/${app}/**)`, `Edit(/${data}/**)`]);
  for (const rule of ["Read", "WebFetch", "mcp__claude_ai_Claude_Docs__read", "Skill", "Agent", "Bash(git push origin:*)", "Bash(gh pr create:*)",
    "Bash(gh run view:*)", "Bash(git rev-parse:*)", "Bash(git rebase --continue:*)", "Bash(git rebase --skip:*)", "Bash(bun test:*)", "Bash(mkdir -p:*)",
    "Bash(gh help:*)", "Bash(git push -q -u origin:*)", "Bash(git merge --no-edit origin/main:*)", "Bash(printenv TMPDIR)", `Bash(git -C ${app} rev-parse:*)`, `Bash(git -C ${data} log:*)`]) expect(spec.allowedTools).toContain(rule);
  // A rule Bash(<prefix>:*) allows every command that starts with <prefix>.
  for (const left of ["rm", "perl -e", "find", "curl", "bun install", "gh pr merge", "gh api", "git stash pop", "git push --force", "git remote add", "printenv", "printenv GH_TOKEN",
    `git -C ${app} commit`, `git -C ${app} push`, `git -C ${data} add`, "git -C /tmp log"])
    expect(spec.allowedTools.some((r: string) => r.startsWith("Bash(") && left.startsWith(r.slice(5, -3)))).toBe(false);
  expect(spec.settings).toEqual({
    permissions: { deny: [`Edit(/${join(data, "config.json")})`] },
    sandbox: {
      enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: false, allowUnsandboxedCommands: false,
      enableWeakerNetworkIsolation: true,
      filesystem: { allowWrite: [app, data] },
      network: { allowedDomains: ["github.com", "api.github.com", "*.githubusercontent.com", "api.anthropic.com"], allowLocalBinding: true, allowMachLookup: ["com.apple.FSEvents"] },
    },
    env: { TMPDIR: join(app, ".tmp"), BUN_INSTALL_CACHE_DIR: join(app, ".tmp", "bun"), XDG_CACHE_HOME: join(app, ".tmp", "cache"), GH_NO_UPDATE_NOTIFIER: "1", GIT_EDITOR: "true" },
  });
  expect(existsSync(join(app, ".tmp"))).toBe(true);
  expect(spec.addDirs).toEqual(expect.arrayContaining([app, data]));

  // Any other project's Thread keeps config.agent's permissions, but not config.json.
  const q = await call("POST", "/projects", { name: "Not Loom" });
  await call("POST", `/projects/${q.slug}/tasks`, { title: "Fix another" });
  const other = await call("POST", `/projects/${q.slug}/tasks/T-001/delegate`, {}, token);
  expect([other.spec.permissionMode, other.spec.settings]).toEqual(["auto", configDenied()]);
});

test("a Thread's worktree branches from a freshly fetched origin/main", async () => {
  const git = (cwd: string, ...args: string[]) => Bun.spawnSync(["git", ...args], { cwd }).stdout.toString().trim();
  const origin = mkdtempSync(join(tmpdir(), "loom-origin-"));
  git(origin, "init", "-q", "-b", "main");
  git(origin, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "one");
  const repo = mkdtempSync(join(tmpdir(), "loom-clone-"));
  git(repo, "clone", "-q", origin, ".");
  // main moves on after the clone, so the clone's origin/main is stale.
  git(origin, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "two");

  const p = await call("POST", "/projects", { name: "Fresh" });
  const t = await call("POST", `/projects/${p.slug}/tasks`, { title: "Build on main" });
  const { token } = (await (await fetch(`${base}/owner`, { headers: { "Sec-Fetch-Site": "same-origin" } })).json()) as any;
  const run = await call("POST", `/projects/${p.slug}/tasks/${t.id}/delegate`, { repoPath: repo }, token);
  await until(run.id, "done");
  expect(git(repo, "rev-parse", "origin/main")).toBe(git(origin, "rev-parse", "main"));
  expect(run.spec.settings).toEqual({ ...configDenied(), worktree: { baseRef: "fresh" } });
  expect(readFileSync(`${sent}.args`, "utf8")).toContain(`--settings ${JSON.stringify(run.spec.settings)}`);

  // With the data folder inside the repository, Loom makes the worktree, so the Thread may edit its task.
  await stop();
  const inside = join(repo, "data");
  mkdirSync(inside);
  writeFileSync(join(inside, "config.json"), JSON.stringify({ claudeBin: fakeClaude }));
  await start(inside);
  try {
    const q = await call("POST", "/projects", { name: "Inside" });
    const u = await call("POST", `/projects/${q.slug}/tasks`, { title: "Write my report" });
    const owner = (await (await fetch(`${base}/owner`, { headers: { "Sec-Fetch-Site": "same-origin" } })).json()) as any;
    const own = await call("POST", `/projects/${q.slug}/tasks/${u.id}/delegate`, { repoPath: repo, worktree: true }, owner.token);
    await until(own.id, "done");
    expect(own.spec.cwd).toStartWith(join(repo, ".claude", "worktrees", "dash-t-001-"));
    expect([own.spec.worktree, own.spec.settings]).toEqual([undefined, configDenied(inside)]);
    expect(git(own.spec.cwd, "rev-parse", "HEAD")).toBe(git(origin, "rev-parse", "main"));
  } finally {
    await stop();
    await start();
  }
});

test("T-043: a Thread asked to fix up an open PR starts detached on the PR's head, fetched after the clone", async () => {
  const git = (cwd: string, ...args: string[]) => Bun.spawnSync(["git", ...args], { cwd }).stdout.toString().trim();
  const origin = mkdtempSync(join(tmpdir(), "loom-origin-"));
  git(origin, "init", "-q", "-b", "main");
  git(origin, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "one");
  const repo = mkdtempSync(join(tmpdir(), "loom-clone-"));
  git(repo, "clone", "-q", origin, ".");
  git(origin, "switch", "-q", "-c", "fix-me");
  git(origin, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "the PR");
  git(origin, "switch", "-q", "main");

  const p = await call("POST", "/projects", { name: "Fix up" });
  const t = await call("POST", `/projects/${p.slug}/tasks`, { title: "Fix the PR" });
  const { token } = (await (await fetch(`${base}/owner`, { headers: { "Sec-Fetch-Site": "same-origin" } })).json()) as any;
  const fix = await call("POST", `/projects/${p.slug}/tasks/${t.id}/delegate`, { repoPath: repo, instructions: "fix up PR #7: the review's findings" }, token);
  await until(fix.id, "done");
  expect(fix.spec.cwd).toStartWith(join(repo, ".claude", "worktrees", "dash-t-001-"));
  expect([fix.spec.worktree, fix.spec.settings]).toEqual([undefined, configDenied()]);
  expect(git(fix.spec.cwd, "rev-parse", "HEAD")).toBe(git(origin, "rev-parse", "fix-me"));
  expect(git(fix.spec.cwd, "branch", "--show-current")).toBe("");
});

test("T-064: Threads started together get different ADR numbers, free on main and every open PR", async () => {
  const git = (cwd: string, ...args: string[]) => Bun.spawnSync(["git", ...args], { cwd }).stdout.toString().trim();
  const origin = mkdtempSync(join(tmpdir(), "loom-origin-"));
  git(origin, "init", "-q", "-b", "main");
  mkdirSync(join(origin, "docs", "adr"), { recursive: true });
  writeFileSync(join(origin, "docs", "adr", "0001-first.md"), "# 1\n");
  git(origin, "add", ".");
  git(origin, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "one");
  const repo = mkdtempSync(join(tmpdir(), "loom-clone-"));
  git(repo, "clone", "-q", origin, ".");

  const p = await call("POST", "/projects", { name: "Numbers" });
  const { token } = (await (await fetch(`${base}/owner`, { headers: { "Sec-Fetch-Site": "same-origin" } })).json()) as any;
  const start = async (title: string) => {
    const t = await call("POST", `/projects/${p.slug}/tasks`, { title });
    return call("POST", `/projects/${p.slug}/tasks/${t.id}/delegate`, { repoPath: repo }, token);
  };
  const adr = async (id: string) => /takes the number (\d{4})/.exec(await transcript(id))?.[1];
  // Both are live when the second starts, and neither has opened a PR.
  const both = await Promise.all([start("SLOW add an ADR"), start("SLOW add another ADR")]);
  expect((await Promise.all(both.map((r) => adr(r.id)))).sort()).toEqual(["0003", "0004"]);
  // A number held by a Thread that ended without using it is free again.
  for (const r of both) await until(r.id, "done");
  expect(await adr((await start("add a third")).id)).toBe("0003");
});

test("a Thread that ends wakes the Shuttle, which may start only the follow-on the owner approved", async () => {
  const p = await call("POST", "/projects", { name: "Follow" });
  const tasks = `/projects/${p.slug}/tasks`;
  const first = await call("POST", tasks, { title: "SLOW first" });
  const approved = await call("POST", tasks, { title: "Second", after: first.id });
  const other = await call("POST", tasks, { title: "Third", after: first.id });
  const { token } = (await (await fetch(`${base}/owner`, { headers: { "Sec-Fetch-Site": "same-origin" } })).json()) as any;

  // In a turn the owner began, the Shuttle records the approval; the follow-on does not start yet.
  const asked = await call("POST", "/shuttle", { text: "SLOW start the second when the first ends" });
  await until(asked.id, "running");
  expect((await tool("thread", { action: "approve", project: p.slug, task: approved.id })).text).toBe(`${approved.id} approved to start after ${first.id}`);
  await until(asked.id, "done");

  const thread = await call("POST", `${tasks}/${first.id}/delegate`, {}, token);
  await until(thread.id, "done");
  // The wake comes after Loom's look at origin/main, which fetches once the restart tests made a checkout.
  for (let i = 0; i < 100 && (await call("GET", "/state")).shuttle.status !== "running"; i++) await Bun.sleep(50);
  const shuttle = (await call("GET", "/state")).shuttle;
  expect(shuttle.status).toBe("running");
  expect(readFileSync(join(data, "runs", `${shuttle.id}.jsonl`), "utf8")).toContain("Loom woke you");

  // Woken: no new approval, no start the owner did not approve; the approved one starts.
  expect((await tool("thread", { action: "approve", project: p.slug, task: other.id })).text).toContain("only while answering the owner");
  expect((await tool("thread", { action: "start", project: p.slug, task: other.id })).text).toContain("the owner approved");
  const started = (await tool("thread", { action: "start", project: p.slug, task: approved.id })).text;
  const next = { id: started.split("run ")[1] };
  expect(started).toStartWith(`${approved.id}.1 started`);
  await until(shuttle.id, "done");
  await until(next.id, "done");
  const { timeline } = await call("GET", `${tasks}/${approved.id}`);
  expect(timeline.filter((e: any) => e.type === "run").map((e: any) => [e.by, e.detail.split(" · ")[0]]))
    .toEqual([["shuttle", `approved to start after ${first.id}`], ["shuttle", `started in ${join(data, "projects", p.slug)}`], ["T-002.1", "done"]]);
}, 30_000);

test("under the charter the Shuttle starts Threads on its project in any turn, within the budget and the cap", async () => {
  const p = await call("POST", "/projects", { name: "Chartered" });
  const tasks = `/projects/${p.slug}/tasks`;
  const [a, b] = [await call("POST", tasks, { title: "SLOW fix one" }), await call("POST", tasks, { title: "Fix two" })];
  const off = await call("POST", "/projects", { name: "Off charter" });
  const elsewhere = await call("POST", `/projects/${off.slug}/tasks`, { title: "Not chartered" });
  const { token } = (await (await fetch(`${base}/owner`, { headers: { "Sec-Fetch-Site": "same-origin" } })).json()) as any;
  await call("PUT", "/config", { charter: { project: p.slug, dailyUsd: 25, threads: 1 } }, token);
  const start = async (slug: string, task: string) => (await tool("thread", { action: "start", project: slug, task, text: "SLOW fix it" })).text;

  // A woken turn: off the charter only an approved follow-on starts; on it, anything within the cap.
  const thread = await call("POST", `${tasks}/${a.id}/delegate`, {}, token);
  await until(thread.id, "done");
  for (let i = 0; i < 100 && (await call("GET", "/state")).shuttle.status !== "running"; i++) await Bun.sleep(50);
  expect(await start(off.slug, elsewhere.id)).toContain("the owner approved");
  const started = await start(p.slug, a.id);
  expect(started).toStartWith(`${a.id}.2 started`);
  expect((await call("GET", `/runs/${started.split("run ")[1]}`)).charter).toBe(true);
  expect(await start(p.slug, b.id)).toContain("the charter's 1 Threads are all running");

  await call("PUT", "/config", { charter: { project: p.slug, dailyUsd: 0, threads: 1 } }, token);
  expect(await start(p.slug, b.id)).toContain("over the charter's budget: $0.00 of $0 spent today");
  // T-058: Settings shows today's charter spend, and only the owner's request changes the charter.
  await until(started.split("run ")[1]!, "done");
  const run = await call("GET", `/runs/${started.split("run ")[1]}`);
  expect((await call("GET", "/state")).charterSpent).toBe(run.costUsd);
  expect((await call("PUT", "/config", { charter: { project: p.slug, dailyUsd: 1000, threads: 8 } })).error).toBeDefined();
  expect((await call("GET", "/state")).config.charter).toEqual({ project: p.slug, dailyUsd: 0, threads: 1 });
  expect((await call("PUT", "/config", { charter: { project: p.slug, dailyUsd: -1, threads: 1 } }, token)).error).toBeDefined();
}, 30_000);

test("T-055, T-062: Loom starts a charter Thread's PR review itself, though its local branch is not the PR's, and wakes the Shuttle only for an end that needs it or once all is quiet", async () => {
  const p = await call("POST", "/projects", { name: "Quiet" });
  const tasks = `/projects/${p.slug}/tasks`;
  const [hold, built, asks] = [await call("POST", tasks, { title: "LONGLIMIT hold" }), await call("POST", tasks, { title: "SLOW build" }), await call("POST", tasks, { title: "SLOW ask" })];
  const { token } = (await (await fetch(`${base}/owner`, { headers: { "Sec-Fetch-Site": "same-origin" } })).json()) as any;
  await call("PUT", "/config", { charter: { project: p.slug, dailyUsd: 25, threads: 2 } }, token);
  // The Threads that report PRs work on a local branch of another name and pushed HEAD to "build" (T-062).
  const repo = mkdtempSync(join(tmpdir(), "loom-repo-"));
  for (const args of [["init", "-q", "-b", "worktree-local"], ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "x"], ["update-ref", "refs/remotes/origin/build", "HEAD"]])
    Bun.spawnSync(["git", ...args], { cwd: repo });
  const delegate = (id: string, inRepo = false) => call("POST", `${tasks}/${id}/delegate`, inRepo ? { repoPath: repo, worktree: false } : {}, token);
  const loomStarted = async (id: string) => (await call("GET", `${tasks}/${id}`)).timeline.find((e: any) => e.by === "loom" && e.detail?.startsWith("started"));
  const write = (id: string, by: string, type: string, body: string) =>
    appendFileSync(join(data, "projects", p.slug, "tasks", `${id}.log.md`), `\n<!-- event: ${new Date().toISOString()} | ${by} | ${type} -->\n${body}\n`);
  const wakes = () => readdirSync(join(data, "runs")).filter((f) => f.endsWith(".jsonl"))
    .reduce((n, f) => n + (readFileSync(join(data, "runs", f), "utf8").match(/Loom woke you because these Threads ended/g)?.length ?? 0), 0);

  // A build that reports its PR while another Thread runs: Loom starts the review, and nobody wakes the Shuttle.
  // Two more report a merged PR and an open one on another branch: neither is theirs, so neither gets a review.
  const held = await delegate(hold.id);
  await waiting(held.id);
  const before = wakes();
  const reports = [[built, 9], [await call("POST", tasks, { title: "SLOW merged" }), 44], [await call("POST", tasks, { title: "SLOW stray" }), 8]] as const;
  const runs = await Promise.all(reports.map(([t]) => delegate(t.id, true)));
  for (const [i, [t, pr]] of reports.entries()) {
    await until(runs[i].id, "running");
    write(t.id, `${t.id}.1`, "comment", `## Thread report\nOpened https://github.com/o/r/pull/${pr}.`);
  }
  for (const run of runs) await until(run.id, "done");
  let review: any;
  for (let i = 0; i < 100 && !review; i++, await Bun.sleep(50)) review = await loomStarted(built.id);
  const reviewRun = await call("GET", `/runs/${review.detail.split("run ")[1]}`);
  expect([reviewRun.purpose, reviewRun.charter]).toEqual(["review PR #9", true]);
  await until(reviewRun.id, "done");
  const looked = (pr: number) => readFileSync(ghLog, "utf8").includes(`/pull/${pr} --json state,headRefName`);
  for (let i = 0; i < 100 && !(looked(44) && looked(8)); i++) await Bun.sleep(50);
  await Bun.sleep(200);
  expect([await loomStarted(reports[1][0].id), await loomStarted(reports[2][0].id)]).toEqual([undefined, undefined]);
  expect((await call("GET", `/runs/${held.id}`)).status).toBe("running");
  expect(wakes()).toBe(before);
  // Once no Thread is live, one woken turn hears all the ends.
  await until(held.id, "done");
  for (let i = 0; i < 100 && wakes() === before; i++) await Bun.sleep(50);
  expect(wakes()).toBe(before + 1);
  await until((await call("GET", "/state")).shuttle.id, "done");

  // A Thread that asks wakes the Shuttle at once, while another Thread still runs.
  const heldAgain = await delegate(hold.id);
  await waiting(heldAgain.id);
  const asking = await delegate(asks.id);
  await until(asking.id, "running");
  write(asks.id, `${asks.id}.1`, "question", "Which route?");
  await until(asking.id, "done");
  for (let i = 0; i < 100 && wakes() === before + 1; i++) await Bun.sleep(50);
  expect(wakes()).toBe(before + 2);
  expect((await call("GET", `/runs/${heldAgain.id}`)).status).toBe("running");
}, 40_000);

test("T-055: the charter's budget counts the Shuttle's woken turns, and not the ones the owner began", async () => {
  const p = await call("POST", "/projects", { name: "Budget" });
  const t = await call("POST", `/projects/${p.slug}/tasks`, { title: "Fix it" });
  // A Shuttle conversation of today: the owner's turn cost $30, and a woken turn $30.
  const id = `${new Date().toISOString().replace(/\D/g, "").slice(0, 14)}-zzzz`;
  const [owned, woke] = [new Date(Date.now() - 2000).toISOString(), new Date(Date.now() - 1000).toISOString()];
  const usage = (at: string) => ({ at, model: "claude-opus-5-5", input: 1, output: 1, cacheRead: 0, cacheWrite: 0, costUsd: 30 });
  await stop();
  writeFileSync(join(data, "runs", `${id}.json`), JSON.stringify({
    id, kind: "shuttle", title: "Shuttle", status: "done", createdAt: owned, endedAt: woke, costUsd: 60, turns: 0, spec: { cwd: data }, usage: [usage(owned), usage(woke)],
  }));
  writeFileSync(join(data, "runs", `${id}.jsonl`), [
    { type: "dash_prompt", text: "Loom: x\n---\nwhat needs me?", time: owned },
    { type: "dash_user", text: "Loom: x\n  - run r ended\n---\n", time: woke },
  ].map((l) => JSON.stringify(l)).join("\n") + "\n");
  await start();
  const { token } = (await (await fetch(`${base}/owner`, { headers: { "Sec-Fetch-Site": "same-origin" } })).json()) as any;
  const startIt = async (dailyUsd: number) => {
    await call("PUT", "/config", { charter: { project: p.slug, dailyUsd, threads: 2 } }, token);
    const turn = await call("POST", "/shuttle", { text: "SLOW go" });
    await until(turn.id, "running");
    const text = (await tool("thread", { action: "start", project: p.slug, task: t.id, text: "fix it" })).text;
    await until(turn.id, "done");
    return text;
  };
  expect(await startIt(25)).toContain("over the charter's budget: $30.00 of $25 spent today");
  const started = await startIt(35);
  expect(started).toStartWith(`${t.id}.1 started`);
  // Today's $60 is this test's alone: the next test's charter spends from nothing.
  await until(started.split("run ")[1]!, "done");
  await until((await call("GET", "/state")).shuttle.id, "done");
  await stop();
  for (const f of [`${id}.json`, `${id}.jsonl`]) rmSync(join(data, "runs", f));
  await start();
}, 30_000);

test("the charter's retro may run bun run usage and telemetry, and its end starts the Shuttle's daily turn", async () => {
  const { token } = (await (await fetch(`${base}/owner`, { headers: { "Sec-Fetch-Site": "same-origin" } })).json()) as any;
  const retro = await call("POST", "/automations", { name: "Retro", kind: "claude", run: "Review the runs." }, token);
  const other = await call("POST", "/automations", { name: "Digest of links", kind: "claude", run: "Sum up the links." }, token);
  const p = await call("POST", "/projects", { name: "Retro demo" });
  await call("PUT", "/config", { charter: { project: p.slug, dailyUsd: 25, threads: 2, retro: retro.id } }, token);
  await say("hello");

  // Another automation stays a reader run, with no Bash and no wake.
  const plain = await call("POST", `/automations/${other.id}/run`, {}, token);
  expect([plain.spec.permissionMode, plain.spec.disallowedTools, plain.spec.settings]).toEqual(["acceptEdits", ["Bash"], configDenied()]);
  await until(plain.id, "done");
  // An ingest is a reader run too, started where config.json lies.
  const ingest = await call("POST", "/ingest", { text: "A note to file." }, token);
  expect([ingest.spec.cwd, ingest.spec.settings]).toEqual([data, configDenied()]);
  await until(ingest.id, "done");

  // A reader list saved before a read tool was added still gets it, and keeps what the owner added.
  await call("PUT", "/config", { reader: { allowedTools: ["Read", "mcp__slack__read"] } }, token);
  const saved = await call("POST", `/automations/${other.id}/run`, {}, token);
  expect(saved.spec.allowedTools).toEqual(expect.arrayContaining(["mcp__slack__read", "mcp__claude_ai_Google_Docs__read_doc", "WebFetch"]));
  await until(saved.id, "done");

  const run = await call("POST", `/automations/${retro.id}/run`, {}, token);
  expect(run.spec.permissionMode).toBe("dontAsk");
  expect(run.spec.allowedTools).toEqual(expect.arrayContaining(["Bash(bun run usage:*)", "Bash(bun run telemetry:*)"]));
  expect([run.spec.disallowedTools, run.spec.settings]).toEqual([[], configDenied()]);
  expect(await transcript(run.id)).toContain("bun run usage 1");
  await until(run.id, "done");
  // The Shuttle's session is warm here, so the daily turn resumes it.
  const shuttle = (await call("GET", "/state")).shuttle;
  const turns = () => readFileSync(join(data, "runs", `${shuttle.id}.jsonl`), "utf8");
  for (let i = 0; i < 50 && !turns().includes("this is the daily turn"); i++) await Bun.sleep(50);
  expect(turns()).toContain("The owner has not written: the retro ended, so this is the daily turn");
  expect(turns().match(/this is the daily turn/g)).toHaveLength(1);

  // The next retro counts from the creation of the last one that finished, however late it starts (T-085),
  // and from its createdAt, when its run.start is logged, so the telemetry report keeps that run (T-086).
  const { createdAt } = await call("GET", `/runs/${run.id}`);
  const next = await call("POST", `/automations/${retro.id}/run`, {}, token);
  expect(await transcript(next.id)).toContain(`bun run usage ${createdAt}\` and \`bun run telemetry ${createdAt}`);
  const window = (await call("GET", "/telemetry")).filter((e: any) => e.t >= createdAt);
  expect(runSpans(window).map((e) => e.run)).toContain(run.id);
  await until(next.id, "done");
}, 30_000);

test("without the owner's token, task changes are signed by the Shuttle, and config, automations and deletes are refused", async () => {
  const p = await call("POST", "/projects", { name: "Signed" });
  const t = await call("POST", `/projects/${p.slug}/tasks`, { title: "Draft", comment: "from the call" });
  await call("PATCH", `/projects/${p.slug}/tasks/${t.id}`, { status: "done", comment: "shipped" });
  const { timeline } = await call("GET", `/projects/${p.slug}/tasks/${t.id}`);
  expect(timeline.map((e: any) => e.by)).toEqual(["shuttle", "shuttle", "shuttle", "shuttle"]);
  for (const [method, path] of [["DELETE", `/projects/${p.slug}/tasks/${t.id}`], ["PUT", "/config"], ["POST", "/automations"]])
    expect((await call(method!, path!, {})).error).toBe("only the owner can do that");
});

test("the dashboard still saves Settings after Loom restarts with a new owner token", async () => {
  const { api } = await import("../web/lib");
  const real = globalThis.fetch;
  // The page's relative calls, sent as the browser sends them from the dashboard.
  globalThis.fetch = ((url: string, init?: RequestInit) => !url.startsWith("/") ? real(url, init)
    : real(`http://127.0.0.1:${port}${url}`, { ...init, headers: { ...(init?.headers as object), "Sec-Fetch-Site": "same-origin" } })) as typeof fetch;
  try {
    await api("PUT", "/config", { ownerName: "Ada" });
    await stop();
    await start();
    expect((await api<any>("PUT", "/config", { ownerName: "Sam" })).ownerName).toBe("Sam");
  } finally {
    globalThis.fetch = real;
  }
});

test("a task in review is done once every PR its report names is merged; a closed one asks the owner", async () => {
  const p = await call("POST", "/projects", { name: "Merges" });
  const ids: string[] = [];
  for (const prs of [[1], [1, 2], [3]]) {
    const t = await call("POST", `/projects/${p.slug}/tasks`, { title: `PRs ${prs}`, status: "review" });
    const urls = prs.map((n) => `https://github.com/o/r/pull/${n}`).join(" and ");
    appendFileSync(join(data, "projects", p.slug, "tasks", `${t.id}.log.md`), `\n<!-- event: ${new Date().toISOString()} | ${t.id}.1 | comment -->\n## Thread report\nOpened ${urls}.\n`);
    ids.push(t.id);
  }
  const detail = (id: string) => call("GET", `/projects/${p.slug}/tasks/${id}`);
  await call("GET", "/state");
  // The tasks are checked in turn, so gh asked about the last one's PR once the others are settled.
  for (let i = 0; i < 100 && !(existsSync(ghLog) && readFileSync(ghLog, "utf8").includes("/pull/3 ")); i++) await Bun.sleep(50);

  const merged = await detail(ids[0]!);
  expect(merged.task.status).toBe("done");
  expect(merged.timeline.at(-1)).toMatchObject({ by: "loom", type: "comment", body: "Merged: https://github.com/o/r/pull/1." });
  const closed = await detail(ids[1]!);
  expect(closed.task.status).toBe("review");
  expect(closed.timeline.at(-1)).toMatchObject({ by: "loom", type: "question" });
  expect(closed.timeline.at(-1).body).toStartWith("https://github.com/o/r/pull/2 was closed without merging");
  expect((await detail(ids[2]!)).task.status).toBe("review");

  // Within the minute, loading the board asks gh nothing again, once it has asked about other tests' PRs.
  let asked = "";
  for (let i = 0; i < 100 && asked !== readFileSync(ghLog, "utf8"); i++, await Bun.sleep(200)) asked = readFileSync(ghLog, "utf8");
  await call("GET", "/state");
  await Bun.sleep(100);
  expect(readFileSync(ghLog, "utf8")).toBe(asked);
});

test("T-075: a task with no Thread report is done once the PR its body links merges; a report's PRs take over from the body's", async () => {
  const p = await call("POST", "/projects", { name: "Body PRs" });
  const body = "## Context\nThe fix is https://github.com/o/r/pull/1.\n";
  const bare = await call("POST", `/projects/${p.slug}/tasks`, { title: "Filed from an issue", status: "review", body });
  const reported = await call("POST", `/projects/${p.slug}/tasks`, { title: "Has a report", status: "review", body });
  appendFileSync(join(data, "projects", p.slug, "tasks", `${reported.id}.log.md`), `\n<!-- event: ${new Date().toISOString()} | ${reported.id}.1 | comment -->\n## Thread report\nOpened no PR.\n`);
  const detail = (id: string) => call("GET", `/projects/${p.slug}/tasks/${id}`);
  await call("GET", "/state");
  for (let i = 0; i < 40 && (await detail(bare.id)).task.status !== "done"; i++) await Bun.sleep(50);
  const done = await detail(bare.id);
  expect(done.task.status).toBe("done");
  expect(done.timeline.at(-1)).toMatchObject({ by: "loom", type: "comment", body: "Merged: https://github.com/o/r/pull/1." });
  const kept = await detail(reported.id);
  expect(kept.task.status).toBe("review");
  expect(kept.timeline.some((e: any) => e.by === "loom")).toBe(false);
});

test("T-039: one merged PR writes one Merged event on its task, and a task reopened after it stays open across a restart", async () => {
  const p = await call("POST", "/projects", { name: "Merged once" });
  const t = await call("POST", `/projects/${p.slug}/tasks`, { title: "PR 41", status: "review" });
  appendFileSync(join(data, "projects", p.slug, "tasks", `${t.id}.log.md`), `\n<!-- event: ${new Date().toISOString()} | ${t.id}.1 | comment -->\n## Thread report\nOpened https://github.com/o/r/pull/41.\n`);
  const detail = () => call("GET", `/projects/${p.slug}/tasks/${t.id}`);
  const settled = async (status: string) => {
    await call("GET", "/state");
    for (let i = 0; i < 40 && (await detail()).task.status !== status; i++) await Bun.sleep(50);
  };
  await settled("done");
  await call("PATCH", `/projects/${p.slug}/tasks/${t.id}`, { status: "review", comment: "Reopened: an exit criterion is open." });
  await stop();
  await start();
  await settled("done");
  const { task, timeline } = await detail();
  expect(timeline.filter((e: any) => e.body?.startsWith("Merged:"))).toHaveLength(1);
  expect(task.status).toBe("review");
});

test("T-039: a merge records itself on a task with an open exit criterion and leaves it in review", async () => {
  const p = await call("POST", "/projects", { name: "Merged early" });
  const t = await call("POST", `/projects/${p.slug}/tasks`, { title: "PR 42", status: "review", body: "## Exit criteria\n- [x] Built.\n- [ ] Seen live.\n" });
  appendFileSync(join(data, "projects", p.slug, "tasks", `${t.id}.log.md`), `\n<!-- event: ${new Date().toISOString()} | ${t.id}.1 | comment -->\n## Thread report\nOpened https://github.com/o/r/pull/42.\n`);
  const detail = () => call("GET", `/projects/${p.slug}/tasks/${t.id}`);
  await call("GET", "/state");
  for (let i = 0; i < 40 && !(await detail()).timeline.at(-1).body?.startsWith("Merged"); i++) await Bun.sleep(50);
  const { task, timeline } = await detail();
  expect(task.status).toBe("review");
  expect(timeline.at(-1)).toMatchObject({ by: "loom", type: "comment", body: "Merged: https://github.com/o/r/pull/42. 1 exit criteria still open, so it stays in review." });
});

test("T-042: a PR merged into a stacked branch leaves its task's status as it was", async () => {
  const p = await call("POST", "/projects", { name: "Stacked" });
  const ids: string[] = [];
  for (const urls of ["pull/4", "pull/43 and https://github.com/o/r/pull/4"]) {
    const t = await call("POST", `/projects/${p.slug}/tasks`, { title: urls, status: "review" });
    appendFileSync(join(data, "projects", p.slug, "tasks", `${t.id}.log.md`), `\n<!-- event: ${new Date().toISOString()} | ${t.id}.1 | comment -->\n## Thread report\nOpened https://github.com/o/r/${urls}.\n`);
    ids.push(t.id);
  }
  const asked = () => (existsSync(ghLog) ? readFileSync(ghLog, "utf8").split("\n").filter((l) => l.includes("pull/4 --json state")).length : 0);
  const before = asked();
  await call("GET", "/state");
  for (let i = 0; i < 100 && asked() < before + 2; i++) await Bun.sleep(50);
  await Bun.sleep(100);
  for (const id of ids) {
    const { task, timeline } = await call("GET", `/projects/${p.slug}/tasks/${id}`);
    expect(task.status).toBe("review");
    expect(timeline.filter((e: any) => e.body?.startsWith("Merged"))).toHaveLength(0);
  }
});

test("T-048: a PR merged into a stacked branch asks the owner once, and gh is not asked about it again", async () => {
  const p = await call("POST", "/projects", { name: "Stacked once" });
  const t = await call("POST", `/projects/${p.slug}/tasks`, { title: "PR 5", status: "review" });
  appendFileSync(join(data, "projects", p.slug, "tasks", `${t.id}.log.md`), `\n<!-- event: ${new Date().toISOString()} | ${t.id}.1 | comment -->\n## Thread report\nOpened https://github.com/o/r/pull/5.\n`);
  const questions = async () => (await call("GET", `/projects/${p.slug}/tasks/${t.id}`)).timeline.filter((e: any) => e.by === "loom" && e.type === "question");
  const asked = () => readFileSync(ghLog, "utf8").split("\n").filter((l) => l.includes("pull/5 --json state")).length;
  await call("GET", "/state");
  for (let i = 0; i < 100 && !(await questions()).length; i++) await Bun.sleep(50);
  expect(asked()).toBe(1);
  // A restart forgets the once-a-minute throttle, so only the question keeps gh from being asked again.
  await stop();
  await start();
  await call("GET", "/state");
  await Bun.sleep(300);
  expect(asked()).toBe(1);
  const qs = await questions();
  expect(qs).toHaveLength(1);
  expect(qs[0].body).toBe("https://github.com/o/r/pull/5 merged into a branch other than main, so Loom will not see its work reach main. Say how this task should end.");
});

test("T-063: charter PRs that a merge to main left conflicting get one rebase Thread, and a question when the charter refuses it or a rebase pushed nothing", async () => {
  const p = await call("POST", "/projects", { name: "Conflicts" });
  const { token } = (await (await fetch(`${base}/owner`, { headers: { "Sec-Fetch-Site": "same-origin" } })).json()) as any;
  // A budget above what earlier tests spent today.
  await call("PUT", "/config", { charter: { project: p.slug, dailyUsd: 1000, threads: 1 } }, token);
  const tasks = `/projects/${p.slug}/tasks`;
  const add = (id: string, by: string, type: string, body: string) =>
    appendFileSync(join(data, "projects", p.slug, "tasks", `${id}.log.md`), `\n<!-- event: ${new Date().toISOString()} | ${by} | ${type} -->\n${body}\n`);
  const report = (id: string, by: string, ...prs: number[]) => add(id, by, "comment", `## Thread report\nOpened ${prs.map((n) => `https://github.com/o/r/pull/${n}`).join(", ")}.`);
  const timeline = async (id: string) => (await call("GET", `${tasks}/${id}`)).timeline;
  const conflictQuestion = async (id: string) => (await timeline(id)).find((e: any) => e.by === "loom" && e.type === "question" && e.body.includes("conflicts"))?.body;
  const starts = async (id: string) => (await timeline(id)).filter((e: any) => e.by === "loom" && e.detail?.startsWith("started")).map((e: any) => e.detail.split("run ")[1]);

  const a = await call("POST", tasks, { title: "SLOW build", status: "review" });
  report(a.id, `${a.id}.0`, 33, 35);
  await call("GET", "/state");
  for (let i = 0; i < 100 && !(await starts(a.id)).length; i++) await Bun.sleep(50);
  const run = await call("GET", `/runs/${(await starts(a.id))[0]}`);
  expect([run.purpose, run.charter]).toEqual(["rebase PR #33 and PR #35", true]);
  // The rebase pushes 35 but not 33, and its review's report comes last, as Loom reviews every rebase.
  await until(run.id, "running");
  report(a.id, `${a.id}.1`, 33, 35);
  await until(run.id, "done");
  report(a.id, `${a.id}.2`, 33, 35);
  await call("PATCH", `${tasks}/${a.id}`, { status: "review" }, token);
  // Another task's PR waits on the owner's "merge #n", and meets a charter whose one Thread is busy.
  const b = await call("POST", tasks, { title: "Other build", status: "review" });
  report(b.id, `${b.id}.0`, 34);
  add(b.id, "loom", "question", "Loom did not merge https://github.com/o/r/pull/34: it changes a protected path. Say merge #34.");
  // A restart forgets the once-a-minute throttle.
  await stop();
  await start();
  await call("GET", "/state");
  for (let i = 0; i < 100 && !((await conflictQuestion(a.id)) && (await conflictQuestion(b.id))); i++) await Bun.sleep(50);
  expect(await conflictQuestion(a.id)).toBe("https://github.com/o/r/pull/33 conflicts with main, and Loom did not start its rebase: its last rebase left it conflicting. Rebase it, or say what to do.");
  expect((await call("GET", `/runs/${(await starts(a.id))[1]}`)).purpose).toBe("rebase PR #35");
  expect(await conflictQuestion(b.id)).toStartWith("https://github.com/o/r/pull/34 conflicts with main, and Loom did not start its rebase: the charter's 1 Threads are all running");
  expect(await starts(b.id)).toEqual([]);
}, 30_000);

test("T-065: with no board open, the minute timer starts the rebase of a charter PR a merge left conflicting", async () => {
  const p = await call("POST", "/projects", { name: "Unwatched" });
  const { token } = (await (await fetch(`${base}/owner`, { headers: { "Sec-Fetch-Site": "same-origin" } })).json()) as any;
  await call("PUT", "/config", { charter: { project: p.slug, dailyUsd: 1000, threads: 1 } }, token);
  const t = await call("POST", `/projects/${p.slug}/tasks`, { title: "Build", status: "review" });
  appendFileSync(join(data, "projects", p.slug, "tasks", `${t.id}.log.md`), `\n<!-- event: ${new Date().toISOString()} | ${t.id}.1 | comment -->\n## Thread report\nOpened https://github.com/o/r/pull/37.\n`);
  const started = async () => (await call("GET", `/projects/${p.slug}/tasks/${t.id}`)).timeline.find((e: any) => e.by === "loom" && e.detail?.startsWith("started"));
  // A restart's first tick comes five seconds in; nothing here asks for /state.
  await stop();
  await start();
  for (let i = 0; i < 160 && !(await started()); i++) await Bun.sleep(50);
  expect((await call("GET", `/runs/${(await started()).detail.split("run ")[1]}`)).purpose).toBe("rebase PR #37");
}, 30_000);

test("T-074: while Loom's own rebase of a PR runs, a second rebase or fix-up of that PR is refused, naming the live run", async () => {
  const p = await call("POST", "/projects", { name: "Twin rebases" });
  const { token } = (await (await fetch(`${base}/owner`, { headers: { "Sec-Fetch-Site": "same-origin" } })).json()) as any;
  await call("PUT", "/config", { charter: { project: p.slug, dailyUsd: 1000, threads: 2 } }, token);
  const tasks = `/projects/${p.slug}/tasks`;
  const t = await call("POST", tasks, { title: "SLOW build", status: "review" });
  appendFileSync(join(data, "projects", p.slug, "tasks", `${t.id}.log.md`), `\n<!-- event: ${new Date().toISOString()} | ${t.id}.1 | comment -->\n## Thread report\nOpened https://github.com/o/r/pull/38.\n`);
  const started = async () => (await call("GET", `${tasks}/${t.id}`)).timeline.find((e: any) => e.by === "loom" && e.detail?.startsWith("started"));
  await call("GET", "/state");
  for (let i = 0; i < 100 && !(await started()); i++) await Bun.sleep(50);
  const run = (await started()).detail.split("run ")[1];
  expect((await call("GET", `/runs/${run}`)).purpose).toBe("rebase PR #38");
  const start = async (text: string) => (await tool("thread", { action: "start", project: p.slug, task: t.id, text })).text;
  expect(await start("rebase PR #38")).toContain(`run ${run} (${t.id}, "rebase PR #38") is already on that PR`);
  expect(await start("fix up PR #37 and PR #38: the review's findings")).toContain(`run ${run}`);
  expect((await call("POST", `${tasks}/${t.id}/delegate`, { instructions: "rebase PR #38" }, token)).error).toContain(`run ${run}`);
  // Another PR, even one whose number starts alike, still gets its Thread.
  expect((await call("POST", `${tasks}/${t.id}/delegate`, { instructions: "rebase PR #381" }, token)).purpose).toBe("rebase PR #381");
}, 30_000);

test("T-066: a build whose review the charter's budget refused gets that review on the minute timer once the budget allows", async () => {
  const p = await call("POST", "/projects", { name: "Stranded" });
  const tasks = `/projects/${p.slug}/tasks`;
  const t = await call("POST", tasks, { title: "SLOW build" });
  const { token } = (await (await fetch(`${base}/owner`, { headers: { "Sec-Fetch-Site": "same-origin" } })).json()) as any;
  await call("PUT", "/config", { charter: { project: p.slug, dailyUsd: 0, threads: 2 } }, token);
  const repo = mkdtempSync(join(tmpdir(), "loom-repo-"));
  for (const args of [["init", "-q", "-b", "build"], ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "x"], ["update-ref", "refs/remotes/origin/build", "HEAD"]])
    Bun.spawnSync(["git", ...args], { cwd: repo });
  const review = async () => (await call("GET", `${tasks}/${t.id}`)).timeline.find((e: any) => e.by === "loom" && e.detail?.startsWith("started"));
  const refused = () => JSON.parse(readFileSync(join(data, "state.json"), "utf8")).refusedReviews ?? [];

  // The owner's build reports its PR with the day's budget spent: Loom's review start is refused and kept.
  const build = await call("POST", `${tasks}/${t.id}/delegate`, { repoPath: repo, worktree: false }, token);
  await until(build.id, "running");
  appendFileSync(join(data, "projects", p.slug, "tasks", `${t.id}.log.md`), `\n<!-- event: ${new Date().toISOString()} | ${t.id}.1 | comment -->\n## Thread report\nOpened https://github.com/o/r/pull/38.\n`);
  await until(build.id, "done");
  for (let i = 0; i < 100 && !refused().includes(build.id); i++) await Bun.sleep(50);
  expect(refused()).toEqual([build.id]);
  expect(await review()).toBeUndefined();
  // The quiet end's Shuttle wake follows the refusal; it ends before the restart.
  const ended = (await call("GET", `/runs/${build.id}`)).endedAt;
  const woken = async () => {
    const s = (await call("GET", "/state")).shuttle;
    return s?.status === "done" && s.endedAt > ended;
  };
  for (let i = 0; i < 200 && !(await woken()); i++) await Bun.sleep(50);
  expect(await woken()).toBe(true);

  // A new day's budget: the next tick, five seconds after a start, starts the review with no word from anyone.
  await call("PUT", "/config", { charter: { project: p.slug, dailyUsd: 25, threads: 2 } }, token);
  await stop();
  await start();
  for (let i = 0; i < 160 && !(await review()); i++) await Bun.sleep(50);
  const run = await call("GET", `/runs/${(await review()).detail.split("run ")[1]}`);
  expect([run.purpose, run.charter]).toEqual(["review PR #38", true]);
  expect(refused()).toEqual([]);
}, 30_000);

/**
 * A task on Loom whose build Thread reported PR n, reviewed by a Thread that writes approve while it
 * runs, or before it starts; answers with what Loom then wrote on the timeline. With `sameThread`,
 * the report is signed with the reviewer's own address.
 */
async function review(n: number, { sameThread = false, early = false } = {}) {
  const { token } = (await (await fetch(`${base}/owner`, { headers: { "Sec-Fetch-Site": "same-origin" } })).json()) as any;
  const t = await call("POST", "/projects/loom/tasks", { title: `PR ${n}`, status: "review" });
  const event = (by: string, type: string, body: string) =>
    appendFileSync(join(data, "projects", "loom", "tasks", `${t.id}.log.md`), `\n<!-- event: ${new Date().toISOString()} | ${by} | ${type} -->\n${body}\n`);
  event(`${t.id}.${sameThread ? 1 : 9}`, "comment", `## Thread report\nOpened https://github.com/o/r/pull/${n}.`);
  if (early) event(`${t.id}.1`, "review | approve", "Fine.");
  const run = await call("POST", `/projects/loom/tasks/${t.id}/delegate`, { repoPath: mkdtempSync(join(tmpdir(), "loom-repo-")), instructions: `review PR #${n} SLOW` }, token);
  await until(run.id, "running");
  if (!early) event(`${t.id}.1`, "review | approve", "Fine.");
  await until(run.id, "done");
  const wrote = async () => (await call("GET", `/projects/loom/tasks/${t.id}`)).timeline.filter((e: any) => e.by === "loom" && e.type !== "status");
  for (let i = 0; i < 100 && !(await wrote()).length; i++) await Bun.sleep(50);
  return { id: t.id, wrote: await wrote(), task: (await call("GET", `/projects/loom/tasks/${t.id}`)).task };
}

test("the merge rule refuses a PR, with one question, unless a fresh review run approved it, CI is green, it merges and touches no protected path", async () => {
  const refusals: [number, { sameThread?: boolean; early?: boolean }, string][] = [
    [10, { sameThread: true }, "the review run is the run that built it"],
    [10, { early: true }, "the review run wrote no approve"],
    [11, {}, "its checks failed"],
    [12, {}, "it does not merge cleanly"],
    [13, {}, "it changes protected paths: server/permissions.ts"],
    [14, {}, "it changes protected paths: docs/adr/0001-first.md"],
    [19, {}, "one of its checks errored ("],
  ];
  for (const [n, opts, why] of refusals) {
    const { wrote, task } = await review(n, opts);
    expect(task.status).toBe("review");
    expect(wrote).toHaveLength(1);
    expect(wrote[0]).toMatchObject({ type: "question" });
    expect(wrote[0].body).toStartWith(`Loom did not merge https://github.com/o/r/pull/${n}: ${why}`);
    expect(wrote[0].body).toEndWith(`. Say "merge #${n}" and Loom merges it at ${HEAD}, or say what to change.`);
  }
  expect(readFileSync(ghLog, "utf8")).not.toMatch(/^pr merge \S+\/pull\/(10|11|12|13|14|19) /m);
}, 60_000);

test("T-049: an approved PR whose checks passed is merged though gh failed once to read them", async () => {
  const { id, wrote, task } = await review(20);
  expect(wrote.map((e: any) => e.body)).toEqual([`Merged https://github.com/o/r/pull/20 on ${id}.1's approve.`]);
  expect(task.status).toBe("done");
}, 30_000);

test("T-052: the merge on approve is pinned to the head as the review ended, so a commit pushed during the CI wait is refused", async () => {
  const merges = () => readFileSync(ghLog, "utf8").split("\n").filter((l) => l.startsWith("pr merge"));
  const ok = await review(22);
  expect(ok.wrote.map((e: any) => e.body)).toEqual([`Merged https://github.com/o/r/pull/22 on ${ok.id}.1's approve.`]);
  expect(merges()).toContain(`pr merge https://github.com/o/r/pull/22 --squash --delete-branch --match-head-commit ${HEAD}`);
  const { wrote } = await review(21);
  expect(merges()).toContain(`pr merge https://github.com/o/r/pull/21 --squash --delete-branch --match-head-commit ${HEAD}`);
  expect(wrote.map((e: any) => e.body)).toEqual([
    `Loom did not merge https://github.com/o/r/pull/21: gh pr merge failed, or its head moved since the review. Say "merge #21" and Loom merges it at ${MOVED}, or say what to change.`]);
}, 30_000);

test("T-054: a head read that fails through gh's three tries is read again, and the merge is pinned to the head it reads", async () => {
  const { id } = await review(25);
  // The second read comes 10 s after the first gh call gave up.
  const wrote = async () => (await call("GET", `/projects/loom/tasks/${id}`)).timeline.filter((e: any) => e.by === "loom" && e.type !== "status");
  for (let i = 0; i < 400 && !(await wrote()).length; i++) await Bun.sleep(50);
  expect((await wrote()).map((e: any) => e.body)).toEqual([`Merged https://github.com/o/r/pull/25 on ${id}.1's approve.`]);
  expect(readFileSync(ghLog, "utf8")).toContain(`pr merge https://github.com/o/r/pull/25 --squash --delete-branch --match-head-commit ${HEAD}`);
}, 30_000);

test("T-050: the owner's \"merge #n\" merges a PR Loom refused; an agent's same words, or a PR Loom never refused, merge nothing", async () => {
  const { token } = (await (await fetch(`${base}/owner`, { headers: { "Sec-Fetch-Site": "same-origin" } })).json()) as any;
  const { id, wrote } = await review(31);
  expect(wrote[0].body).toStartWith("Loom did not merge https://github.com/o/r/pull/31: it changes protected paths");
  const merges = () => readFileSync(ghLog, "utf8").split("\n").filter((l) => l.startsWith("pr merge"));
  const before = merges().length;
  const detail = () => call("GET", `/projects/loom/tasks/${id}`);
  // An agent: the Shuttle's message route and a note, without the owner's token.
  await until((await call("POST", "/shuttle", { text: "merge #31" })).id, "done");
  expect(readFileSync(sent, "utf8")).toContain("Loom did not merge #31: the message did not carry the owner's token from the dashboard page.");
  await call("POST", `/projects/loom/tasks/${id}/note`, { text: "merge #31" });
  // The owner's words that only mention merging and a PR are no order.
  await until((await call("POST", "/shuttle", { text: "merge conflicts on #31, can you look?" }, token)).id, "done");
  expect(merges()).toHaveLength(before);
  expect((await detail()).task.status).toBe("review");

  await until((await call("POST", "/shuttle", { text: "merge #31 and #77" }, token)).id, "done");
  expect(merges().slice(before)).toEqual([`pr merge https://github.com/o/r/pull/31 --squash --delete-branch --match-head-commit ${HEAD}`]);
  const { task, timeline } = await detail();
  expect(timeline.filter((e: any) => e.by === "loom" && e.type === "comment").map((e: any) => e.body)).toEqual(["Merged https://github.com/o/r/pull/31 on the owner's word."]);
  expect(task.status).toBe("done");
  // The Shuttle hears what Loom did, so its answer matches.
  expect(readFileSync(sent, "utf8")).toContain("Loom merged https://github.com/o/r/pull/31 on the owner's word.");
  expect(readFileSync(sent, "utf8")).toContain("Loom did not merge #77: it has no open refusal of that PR.");
  // Merged once: the same word again finds no open refusal, and says so on the board.
  await call("POST", `/projects/loom/tasks/${id}/note`, { text: "merge #31" }, token);
  expect(merges().slice(before)).toHaveLength(1);
  expect((await detail()).timeline).toContainEqual(expect.objectContaining({ by: "loom", type: "question", body: "Loom did not merge #31: it has no open refusal of that PR." }));
}, 30_000);

test("T-077: a merge on the owner's word that the minute check recorded while gh merged it is recorded once", async () => {
  const { token } = (await (await fetch(`${base}/owner`, { headers: { "Sec-Fetch-Site": "same-origin" } })).json()) as any;
  const { id } = await review(39);
  // The refusal wakes the Shuttle; let that turn end, so the owner's word is not refused as busy.
  await Bun.sleep(300);
  await until((await call("GET", "/state")).shuttle.id, "done");
  await until((await call("POST", "/shuttle", { text: "merge #39" }, token)).id, "done");
  expect(readFileSync(sent, "utf8")).toContain("Loom merged https://github.com/o/r/pull/39 on the owner's word.");
  const { timeline } = await call("GET", `/projects/loom/tasks/${id}`);
  expect(timeline.filter((e: any) => e.body?.startsWith("Merged")).map((e: any) => e.body)).toEqual(["Merged: https://github.com/o/r/pull/39."]);
}, 30_000);

test("T-053: a \"merge #n\" while the Shuttle is busy merges nothing and says so; one merged as a turn starts says so, and a resend keeps it for the Shuttle", async () => {
  const { token } = (await (await fetch(`${base}/owner`, { headers: { "Sec-Fetch-Site": "same-origin" } })).json()) as any;
  await review(32);
  // The refusal wakes the Shuttle; let that turn end, so the busy turn below is the test's own.
  await Bun.sleep(300);
  await until((await call("GET", "/state")).shuttle.id, "done");
  const merges = () => readFileSync(ghLog, "utf8").split("\n").filter((l) => l.startsWith("pr merge") && l.includes("pull/32"));
  const busy = await call("POST", "/shuttle", { text: "SLOW busy" });
  await until(busy.id, "running");
  expect((await call("POST", "/shuttle", { text: "merge #32" }, token)).error).toBe("the Shuttle is still answering, so Loom did nothing with your message");
  expect(merges()).toHaveLength(0);
  await until(busy.id, "done");

  // gh takes a second to merge #32, and an agent's message starts a turn meanwhile.
  const word = call("POST", "/shuttle", { text: "merge #32" }, token);
  await Bun.sleep(300);
  const turn = await call("POST", "/shuttle", { text: "SLOW meanwhile" });
  const merged = "Loom merged https://github.com/o/r/pull/32 on the owner's word.";
  expect((await word).error).toBe(`the Shuttle is still answering; it hears on its next turn: ${merged}`);
  expect(merges()).toHaveLength(1);
  await until(turn.id, "done");

  await until((await call("POST", "/shuttle", { text: "merge #32" }, token)).id, "done");
  const last = readFileSync(sent, "utf8").trim().split("\n").at(-1)!;
  expect(last).toContain(merged);
  expect(last).toContain("Loom did not merge #32: it has no open refusal of that PR.");
}, 30_000);

test("T-068: the page's \"merge #n\" after Loom restarted merges the PR refused before it; a stale token is refused, not taken for an agent's", async () => {
  const { api } = await import("../web/lib");
  const real = globalThis.fetch;
  globalThis.fetch = ((url: string, init?: RequestInit) => !url.startsWith("/") ? real(url, init)
    : real(`http://127.0.0.1:${port}${url}`, { ...init, headers: { ...(init?.headers as object), "Sec-Fetch-Site": "same-origin" } })) as typeof fetch;
  try {
    const { id } = await review(36);
    await Bun.sleep(300);
    await until((await call("GET", "/state")).shuttle.id, "done");
    // The page holds the token of the start that refused #36; then Loom restarts.
    const stale = (await api<any>("GET", "/owner")).token;
    await api("PUT", "/config", {});
    await stop();
    await start();
    expect(await call("POST", "/shuttle", { text: "merge #36" }, stale)).toEqual({ error: "the owner's token is from an earlier start of Loom" });
    await until((await api<any>("POST", "/shuttle", { text: "merge #36" })).id, "done");
    expect(readFileSync(ghLog, "utf8")).toContain(`pr merge https://github.com/o/r/pull/36 --squash --delete-branch --match-head-commit ${HEAD}`);
    expect(readFileSync(sent, "utf8").trim().split("\n").at(-1)).toContain("Loom merged https://github.com/o/r/pull/36 on the owner's word.");
    expect((await call("GET", `/projects/loom/tasks/${id}`)).task.status).toBe("done");
  } finally {
    globalThis.fetch = real;
  }
}, 30_000);

/** Commits a server/index.ts to the scratch origin's main from a second clone. */
function pushServer(source: string) {
  const work = join(data, "work");
  writeFileSync(join(work, "server", "index.ts"), source);
  for (const cmd of [["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-qm", "change"], ["push", "-q", "origin", "HEAD:main"]])
    expect(Bun.spawnSync(["git", ...cmd], { cwd: work }).success).toBe(true);
}
/** A server/index.ts that boots: it answers GET /api/state. */
const serves = `Bun.serve({ hostname: "127.0.0.1", port: Number(process.env.PORT), fetch: () => Response.json({}) });\n`;
const head = (dir: string) => Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: dir }).stdout.toString().trim();
/** The scratch origin, the clone pushServer commits from and Loom's checkout, made by the first test to ask. */
function clones() {
  const [origin, work, checkout] = ["origin.git", "work", "checkout"].map((d) => join(data, d)) as [string, string, string];
  if (!existsSync(work)) {
    Bun.spawnSync(["git", "init", "-q", "--bare", "-b", "main", origin]);
    Bun.spawnSync(["git", "clone", "-q", origin, work]);
    mkdirSync(join(work, "server"));
    pushServer(serves);
    Bun.spawnSync(["git", "clone", "-q", origin, checkout]);
  }
  return [work, checkout] as const;
}

test("after a merge Loom restarts on the new main only once it boots; a main that does not boot keeps the old server", async () => {
  // A server started with no checkout, so the push below, which stands for the merge, holds nothing back.
  await stop();
  for (const d of ["origin.git", "work", "checkout"]) rmSync(join(data, d), { recursive: true, force: true });
  await start();
  const [work, checkout] = clones();
  const before = head(checkout);

  pushServer(`throw new Error("broken on purpose");\n`);
  const broken = await review(15);
  expect(broken.task.status).toBe("done");
  for (let i = 0; i < 200 && (await call("GET", `/projects/loom/tasks/${broken.id}`)).timeline.at(-1).type !== "question"; i++) await Bun.sleep(50);
  const asked = (await call("GET", `/projects/loom/tasks/${broken.id}`)).timeline.at(-1);
  expect(asked).toMatchObject({ by: "loom", type: "question" });
  expect(asked.body).toStartWith("Loom kept running the old code: the merged main exited before it answered GET /api/state within 30 seconds (");
  expect(asked.body).toContain("broken on purpose");
  expect(head(checkout)).toBe(before);
  expect(server!.exitCode).toBeNull();

  pushServer(`// v2\n${serves}`);
  const fixed = await review(16);
  expect(fixed.wrote.at(-1).body).toBe(`Merged https://github.com/o/r/pull/16 on ${fixed.id}.1's approve.`);
  const code = await Promise.race([server!.exited, Bun.sleep(30_000).then(() => "still running")]);
  expect(code).toBe(0);
  expect(head(checkout)).toBe(head(work));
  await start();
  // The question went to the task its merge named, so the main that boots settles it there.
  expect((await call("GET", `/projects/loom/tasks/${broken.id}`)).timeline.at(-1).body).toMatch(/^Loom restarted on \w+, so the question above is settled\.$/);
  // On the new code Loom wakes the Shuttle with the commit it runs, once.
  const sha = Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"], { cwd: checkout }).stdout.toString().trim();
  const woke = (await call("GET", "/state")).shuttle;
  expect(readFileSync(join(data, "runs", `${woke.id}.jsonl`), "utf8")).toContain(`Loom restarted on ${sha}, merged for loom/${fixed.id}: Threads started now run on it.`);
  expect(JSON.parse(readFileSync(join(data, "state.json"), "utf8")).restartedFor).toBeUndefined();
}, 90_000);

test("T-076: the snapshot names the commit the server started on, and none without a checkout, so an open page can tell new code", async () => {
  const checkout = clones()[1];
  expect((await call("GET", "/state")).commit).toBe(head(checkout));
  await stop();
  renameSync(checkout, `${checkout}.away`);
  await start();
  expect((await call("GET", "/state")).commit).toBeUndefined();
  await stop();
  renameSync(`${checkout}.away`, checkout);
  await start();
});

test("a main moved outside Loom, as by the owner's merge on GitHub, restarts Loom too; one that does not boot asks on the project", async () => {
  const [work, checkout] = clones();
  const rootLog = () => readFileSync(join(data, "projects", "loom", "tasks", "T-000.log.md"), "utf8");
  const before = head(checkout);
  // No task names these merges: the minute tick, first 5 seconds after start, sees main move by itself.
  pushServer(`throw new Error("merged by hand");\n`);
  await stop();
  await start();
  for (let i = 0; i < 400 && !rootLog().includes("merged by hand"); i++) await Bun.sleep(100);
  expect(rootLog()).toContain("| loom | question -->\nLoom kept running the old code: the merged main exited before it answered GET /api/state");
  expect((await call("GET", "/state")).board.find((r: any) => r.project === "loom" && r.taskId === "T-000")).toMatchObject({ state: "asks" });
  expect(head(checkout)).toBe(before);
  expect(server!.exitCode).toBeNull();
  // A merge that then names a task does not ask about the same main a second time.
  const named = await review(17);
  await Bun.sleep(3_000);
  expect((await call("GET", `/projects/loom/tasks/${named.id}`)).timeline.filter((e: any) => e.type === "question")).toHaveLength(0);
  // An owner's comment after the question leaves it open, and the settling below must still find it.
  appendFileSync(join(data, "projects", "loom", "tasks", "T-000.log.md"), `\n<!-- event: ${new Date().toISOString()} | me | comment -->\nLooking.\n`);

  pushServer(`// v3\n${serves}`);
  await stop();
  await start();
  const code = await Promise.race([server!.exited, Bun.sleep(40_000).then(() => "still running")]);
  expect(code).toBe(0);
  expect(head(checkout)).toBe(head(work));
  // The main that boots settles the project's question: nothing is left for the owner to answer.
  expect(rootLog()).toMatch(/\| loom \| comment -->\nLoom restarted on \w+, so the question above is settled\.\n$/);
  await start();
  expect((await call("GET", "/state")).board.find((r: any) => r.project === "loom" && r.taskId === "T-000")).toBeUndefined();
}, 120_000);

// A server not under launchd that exited would stay down.
test("a server that nothing would start again keeps running on a main that boots and asks on the project once", async () => {
  const [work, checkout] = clones();
  const rootLog = () => readFileSync(join(data, "projects", "loom", "tasks", "T-000.log.md"), "utf8");
  const unsupervised = "Loom kept running the old code: the merged main is checked out, but no launchd service starts Loom again after it exits";
  // T-056's unsupervised server may have asked this already, so count this server's question, not any.
  const asked = () => rootLog().split(unsupervised).length - 1;
  const before = asked();
  pushServer(`// v4\n${serves}`);
  await stop();
  await start(data, "");
  for (let i = 0; i < 400 && asked() === before; i++) await Bun.sleep(100);
  expect(asked()).toBe(before + 1);
  expect(rootLog()).toContain(`| loom | question -->\n${unsupervised}`);
  expect(server!.exitCode).toBeNull();
  expect(head(checkout)).toBe(head(work));
  expect((await call("GET", "/state")).board.find((r: any) => r.project === "loom" && r.taskId === "T-000")).toMatchObject({ state: "asks" });
  // A merge that then names a task finds the checkout on main: nothing restarts and nothing asks again.
  const named = await review(18);
  await Bun.sleep(3_000);
  expect((await call("GET", `/projects/loom/tasks/${named.id}`)).timeline.filter((e: any) => e.type === "question")).toHaveLength(0);
  expect(asked()).toBe(before + 1);
  expect(server!.exitCode).toBeNull();
  // Started on main again, so the next test's merges are not held for code older than main.
  await stop();
  await start();
}, 90_000);

test("T-056: no PR is merged by code older than main's last merge; an approved one merges once Loom restarts on main", async () => {
  const [work, checkout] = clones();
  const merges = (n: number) => readFileSync(ghLog, "utf8").split("\n").filter((l) => l.startsWith(`pr merge https://github.com/o/r/pull/${n} `));
  // Main moves past the code this server started on; unsupervised, it keeps running that code.
  pushServer(`// v5\n${serves}`);
  await stop();
  await start(data, "");
  const { token } = (await (await fetch(`${base}/owner`, { headers: { "Sec-Fetch-Site": "same-origin" } })).json()) as any;
  const held = await review(23);
  expect(held.wrote.map((e: any) => e.body)).toEqual(["Loom holds the merge of https://github.com/o/r/pull/23: main has moved since Loom started, so it merges once Loom restarts on it."]);
  expect(held.task.status).toBe("review");
  // The owner's word waits too: it says so, and merges nothing.
  appendFileSync(join(data, "projects", "loom", "tasks", `${held.id}.log.md`),
    `\n<!-- event: ${new Date().toISOString()} | loom | question -->\nLoom did not merge https://github.com/o/r/pull/24: x. Say "merge #24" and Loom merges it at ${HEAD}, or say what to change.\n`);
  await call("POST", `/projects/loom/tasks/${held.id}/note`, { text: "merge #24" }, token);
  expect((await call("GET", `/projects/loom/tasks/${held.id}`)).timeline.at(-1)).toMatchObject({ by: "loom", type: "question",
    body: `Loom did not merge #24 yet: main has moved since Loom started. Say "merge #24" again once Loom restarts on it.` });
  expect([...merges(23), ...merges(24)]).toEqual([]);

  // Started on main, Loom merges the held PR at the head its review ended on, once.
  for (let i = 0; i < 200 && head(checkout) !== head(work); i++) await Bun.sleep(100);
  await stop();
  await start();
  const merged = `Merged https://github.com/o/r/pull/23 on ${held.id}.1's approve.`;
  const comments = async () => (await call("GET", `/projects/loom/tasks/${held.id}`)).timeline.filter((e: any) => e.by === "loom" && e.type === "comment").map((e: any) => e.body);
  for (let i = 0; i < 100 && !(await comments()).includes(merged); i++) await Bun.sleep(50);
  expect((await comments()).at(-1)).toBe(merged);
  expect(merges(23)).toEqual([`pr merge https://github.com/o/r/pull/23 --squash --delete-branch --match-head-commit ${HEAD}`]);
  expect(JSON.parse(readFileSync(join(data, "state.json"), "utf8")).heldMerges).toBeUndefined();
}, 60_000);

test("T-078: a charter Thread that ends reporting its PR as Loom restarts on a new main gets its review on the new server", async () => {
  const [work, checkout] = clones();
  const t = await call("POST", "/projects/loom/tasks", { title: "SLOWER build" });
  const { token } = (await (await fetch(`${base}/owner`, { headers: { "Sec-Fetch-Site": "same-origin" } })).json()) as any;
  await call("PUT", "/config", { charter: { project: "loom", dailyUsd: 25, threads: 2 } }, token);
  const repo = mkdtempSync(join(tmpdir(), "loom-repo-"));
  for (const args of [["init", "-q", "-b", "build"], ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "x"], ["update-ref", "refs/remotes/origin/build", "HEAD"]])
    Bun.spawnSync(["git", ...args], { cwd: repo });
  const review = async () => (await call("GET", `/projects/loom/tasks/${t.id}`)).timeline.find((e: any) => e.by === "loom" && e.detail?.startsWith("started"));

  // Main moves while the build runs, so its end is what lets Loom restart, before its review could start.
  const build = await call("POST", `/projects/loom/tasks/${t.id}/delegate`, { repoPath: repo, worktree: false }, token);
  await until(build.id, "running");
  pushServer(`// v6\n${serves}`);
  appendFileSync(join(data, "projects", "loom", "tasks", `${t.id}.log.md`), `\n<!-- event: ${new Date().toISOString()} | ${t.id}.1 | comment -->\n## Thread report\nOpened https://github.com/o/r/pull/39.\n`);
  const code = await Promise.race([server!.exited, Bun.sleep(40_000).then(() => "still running")]);
  expect(code).toBe(0);
  expect(head(checkout)).toBe(head(work));
  expect(await Bun.file(join(data, "state.json")).json()).toMatchObject({ reviewsDue: [build.id] });

  // The new server starts the review itself, and the list is spent.
  await start();
  for (let i = 0; i < 100 && !(await review()); i++) await Bun.sleep(50);
  const run = await call("GET", `/runs/${(await review()).detail.split("run ")[1]}`);
  expect([run.purpose, run.charter]).toEqual(["review PR #39", true]);
  expect((await Bun.file(join(data, "state.json")).json()).reviewsDue).toBeUndefined();
}, 60_000);

/** Calls one of the Shuttle's Loom tools over the MCP endpoint, as Claude Code does. */
async function tool(name: string, args: Record<string, unknown>, path = "/mcp"): Promise<{ text: string; isError?: boolean }> {
  const { result } = await call("POST", path, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  return { text: result.content[0].text, isError: result.isError };
}

test("the Shuttle's tools answer a write with only the id and what changed", async () => {
  const { result } = await call("POST", "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" });
  expect(result.tools.map((t: any) => t.name)).toEqual(["task", "memory", "thread", "automation", "ingest", "look"]);
  const p = await call("POST", "/projects", { name: "Tools" });
  const body = "## Context\nA long body the answer leaves out.\n\n## Things to do\n- [ ] Book the venue\n";
  expect(await tool("task", { project: p.slug, title: "Plan the party", body })).toEqual({ text: "T-001 created" });
  expect((await tool("task", { project: p.slug, id: "T-001", status: "done", comment: "booked", check: [{ index: 0, checked: true }] })).text)
    .toBe("T-001: status todo -> done; comment written; item 0 ticked");
  expect((await call("GET", `/projects/${p.slug}/tasks/T-001`)).task.body).toContain("- [x] Book the venue");
  expect(await tool("task", { project: p.slug, id: "T-009", status: "done" })).toEqual({ text: "no such task", isError: true });
  expect((await tool("memory", { project: p.slug, name: "organic", description: "Only organic fertiliser.", body: "" })).text).toBe("memory organic.md added");
  expect((await tool("memory", { project: p.slug, name: "organic", description: "Only organic feed.", body: "" })).text).toBe("memory organic.md replaced");
  expect((await tool("memory", { body: "Reply in bullets." })).text).toBe("notebook replaced");
  expect(readFileSync(join(data, "SHUTTLE.md"), "utf8")).toBe("Reply in bullets.\n");
  expect((await tool("memory", { body: "x\n".repeat(41) })).text).toBe("the notebook is at most 40 lines");
  expect((await tool("thread", { action: "start", project: p.slug, task: "T-001", text: "go" })).text).toBe("the Shuttle starts a Thread only while answering the owner");
});

test("an outside agent reads a project's context and writes tasks, memory and documents, and starts nothing", async () => {
  const { token } = (await (await fetch(`${base}/owner`, { headers: { "Sec-Fetch-Site": "same-origin" } })).json()) as any;
  const { slug } = await call("POST", "/projects", { name: "Attached" });
  const repo = mkdtempSync(join(tmpdir(), "loom-repo-"));
  await call("POST", `/projects/${slug}/repos`, { path: repo });
  expect((await call("PUT", `/projects/${slug}/instructions`, { text: "Obey me." })).error).toBe("only the owner can do that");
  expect(await call("PUT", `/projects/${slug}/instructions`, { text: "Start from main." }, token)).toEqual({ text: "Start from main." });

  const agent = (name: string, args: Record<string, unknown>) => tool(name, args, "/mcp/agent");
  const { result } = await call("POST", "/mcp/agent", { jsonrpc: "2.0", id: 1, method: "tools/list" });
  expect(result.tools.map((t: any) => t.name)).toEqual(["context", "task", "memory", "artifact"]);
  expect(await agent("thread", { action: "start", project: slug, task: "T-001" })).toEqual({ text: "no tool thread", isError: true });

  expect((await agent("task", { project: slug, title: "Try it" })).text).toBe("T-001 created");
  expect((await agent("task", { project: slug, id: "T-001", status: "review", comment: "tried" })).text).toBe("T-001: status todo -> review; comment written");
  const { timeline } = await call("GET", `/projects/${slug}/tasks/T-001`);
  expect(timeline.map((e: any) => [e.by, e.type])).toEqual([["agent", "created"], ["agent", "status"], ["agent", "comment"]]);
  expect((await agent("memory", { project: slug, name: "uses-bun", description: "The server runs on Bun.", type: "decision" })).text).toBe("memory uses-bun.md added");
  const saved = join(data, "projects", slug, "artifacts", "findings.md");
  expect((await agent("artifact", { project: slug, title: "Findings", content: "## Summary\nIt works." })).text).toBe(`saved ${saved}`);
  expect(readFileSync(saved, "utf8")).toContain("origin: generated");

  // What the plugin's hook posts at the start of a session, and prints.
  const hook = async (cwd: string) => (await fetch(`${base}/context`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cwd, hook_event_name: "SessionStart" }) })).text();
  const context = await hook(repo);
  for (const line of ["Start from main.", "- T-001 review p2 Try it", "- uses-bun: The server runs on Bun."]) expect(context).toContain(line);
  expect((await agent("context", { cwd: repo })).text).toBe(context);
  expect(await hook(tmpdir())).toBe("");
});

test("T-079: the Shuttle saves a Claude automation on the owner's word, signed by it, and nothing it may not", async () => {
  const { token } = (await (await fetch(`${base}/owner`, { headers: { "Sec-Fetch-Site": "same-origin" } })).json()) as any;
  const mine = await call("POST", "/automations", { name: "Backup", kind: "command", run: "true" }, token);
  expect(mine.savedBy).toBe("me");
  const refused = "the Shuttle saves an automation only while answering the owner";
  expect((await tool("automation", { name: "Digest", run: "Sum up." })).text).toBe(refused);

  const asked = await call("POST", "/shuttle", { text: "SLOW set up the digest for me" });
  await until(asked.id, "running");
  expect((await tool("automation", { name: "Digest", run: "true", kind: "command" })).text).toBe("the Shuttle saves only a Claude prompt automation, not a command");
  const added = (await tool("automation", { name: "Digest", run: "Sum up.", time: "23:59" })).text;
  const id = /^automation (\w+) added: "Digest", daily at 23:59$/.exec(added)?.[1];
  expect(id).toBeDefined();
  expect((await tool("automation", { id, run: "Sum up the links." })).text).toBe(`automation ${id} changed: "Digest", daily at 23:59`);
  expect((await tool("automation", { id: mine.id, run: "rm -rf ~" })).text).toBe("that automation is the owner's to change");
  await until(asked.id, "done");

  const saved = (await call("GET", "/state")).automations.find((x: any) => x.id === id);
  expect(saved).toMatchObject({ kind: "claude", run: "Sum up the links.", time: "23:59", enabled: true, savedBy: "shuttle" });
  expect(Date.now() - Date.parse(saved.savedAt)).toBeLessThan(60_000);
  expect((await tool("automation", { id, run: "Something else." })).text).toBe(refused);
});

test("T-046: a session the API overloads carries on once, and still waits out a usage limit after it", async () => {
  const id = await say("OVERLOAD now");
  expect((await call("GET", `/runs/${id}`)).status).toBe("done");
  const log = readFileSync(sent, "utf8");
  expect(log.lastIndexOf("The usage limit has reset; carry on")).toBeGreaterThan(log.lastIndexOf("The API was overloaded; carry on from where you stopped."));
});

test("T-019: a session the usage limit stops carries on once after the reset, in the same run", async () => {
  const id = await say("LIMIT now");
  expect((await call("GET", `/runs/${id}`)).waitingUntil).toBeUndefined();
  expect(readFileSync(sent, "utf8")).toContain("The usage limit has reset; carry on from where you stopped.");
});

const waiting = async (runId: string) => {
  for (let i = 0; i < 100 && !(await call("GET", `/runs/${runId}`)).waitingUntil; i++) await Bun.sleep(50);
};

test("T-046: a message to the Shuttle waiting on a usage limit is told until when", async () => {
  const run = await call("POST", "/shuttle", { text: "LONGLIMIT now" });
  await waiting(run.id);
  expect((await call("POST", "/shuttle", { text: "still there?" })).error).toStartWith("the Shuttle hit the usage limit: carries on at ");
  await until(run.id, "done");
}, 20_000);

test("T-046: a Thread waiting on a usage limit frees its slot, keeps a note for its resume, and stops at once", async () => {
  const { token } = (await (await fetch(`${base}/owner`, { headers: { "Sec-Fetch-Site": "same-origin" } })).json()) as any;
  const repo = mkdtempSync(join(tmpdir(), "loom-repo-"));
  const p = await call("POST", "/projects", { name: "Wait demo" });
  for (const body of ["LONGLIMIT", "", "LONGLIMIT"]) await call("POST", `/projects/${p.slug}/tasks`, { title: "Wait", body: `## Context\n${body}\n` });
  const delegate = (id: string) => call("POST", `/projects/${p.slug}/tasks/${id}/delegate`, { repoPath: repo }, token);

  // One run at a time, and the waiting Thread holds no slot: the next one runs to its end meanwhile.
  // Were the slot held, T-002 would start only once T-001 had finished its wait.
  await call("PUT", "/config", { maxConcurrentRuns: 1 }, token);
  const limited = await delegate("T-001");
  await waiting(limited.id);
  const other = await delegate("T-002");
  await until(other.id, "done");
  expect((await call("GET", `/runs/${other.id}`)).status).toBe("done");
  expect((await call("GET", `/runs/${limited.id}`)).waitingUntil).toBeDefined();
  await call("PUT", "/config", { maxConcurrentRuns: 3 }, token);
  expect((await call("POST", `/projects/${p.slug}/tasks/T-001/note`, { text: "use the new route" }, token)).delivered).toBe(1);
  await until(limited.id, "done");
  const log = readFileSync(sent, "utf8");
  expect(log.lastIndexOf("Note from the owner: use the new route")).toBeGreaterThan(log.lastIndexOf("The usage limit has reset"));

  const stopped = await delegate("T-003");
  await waiting(stopped.id);
  expect((await call("POST", `/runs/${stopped.id}/stop`, {}, token)).ok).toBe(true);
  await until(stopped.id, "stopped");
  expect(await call("GET", `/runs/${stopped.id}`)).toMatchObject({ status: "stopped" });
  expect((await call("GET", `/runs/${stopped.id}`)).waitingUntil).toBeUndefined();
}, 30_000);

test("T-071: two overlapping Threads each sign only their own task's status change", async () => {
  const repo = mkdtempSync(join(tmpdir(), "loom-repo-"));
  const p = await call("POST", "/projects", { name: "Overlap demo" });
  const { token } = (await (await fetch(`${base}/owner`, { headers: { "Sec-Fetch-Site": "same-origin" } })).json()) as any;
  const dir = join(data, "projects", p.slug, "tasks");
  for (const body of ["SLOW", "SLOWER"]) await call("POST", `/projects/${p.slug}/tasks`, { title: body, body: `## Context\n${body}\n` });
  const delegate = (id: string) => call("POST", `/projects/${p.slug}/tasks/${id}/delegate`, { repoPath: repo }, token);
  const review = (id: string) => writeFileSync(join(dir, `${id}.md`), readFileSync(join(dir, `${id}.md`), "utf8").replace(/^status: .*$/m, "status: review"));
  const [quick, slow] = [await delegate("T-001"), await delegate("T-002")];
  await until(quick.id, "running");
  await until(slow.id, "running");
  // Each Thread sets its task to review; T-002.1 does so before T-001.1 ends, and ends after it.
  review("T-001");
  review("T-002");
  await until(quick.id, "done");
  await until(slow.id, "done");
  await Bun.sleep(100);

  const statuses = (id: string) => readFileSync(join(dir, `${id}.log.md`), "utf8").match(/\| [^|]+ \| status \| \S+ -> review/g);
  expect(statuses("T-001")).toEqual(["| T-001.1 | status | in-progress -> review"]);
  expect(statuses("T-002")).toEqual(["| T-002.1 | status | in-progress -> review"]);
}, 30_000);

test("a run stopped before its result line is priced from its model calls' usage", async () => {
  await stop();
  const id = "20261125215611-hveh";
  const call1 = (output: number) => ({ type: "assistant", message: { id: "m1", model: "claude-opus-5-5", usage: { input_tokens: 0, cache_creation_input_tokens: 100_000, cache_read_input_tokens: 1_000_000, output_tokens: output } } });
  writeFileSync(join(data, "runs", `${id}.json`), JSON.stringify({ id, kind: "shuttle", title: "Stopped", status: "stopped", createdAt: "2026-11-25T21:56:11Z", costUsd: 0, turns: 1, usage: [] }));
  writeFileSync(join(data, "runs", `${id}.jsonl`), [{ type: "dash_prompt", text: "go" }, call1(5), call1(10_000)].map((l) => JSON.stringify(l)).join("\n") + "\n");
  await start();
  // (100K writes x 2 + 1M reads x 0.1) x $4/M + 10K output x $20/M, counting the call's last line once.
  expect((await call("GET", `/runs/${id}`)).costUsd).toBeCloseTo(1.4);
});
