// Routing, actions, automations and the watcher.

import { existsSync, mkdtempSync, rmSync, symlinkSync, watch } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, sep } from "node:path";
import index from "../web/index.html";
import { initBackup, pushIfDue, scheduleBackup } from "./backup";
import { projectAt, projectContext } from "./context";
import { configDenied, LOOM_PROJECT, loomThreadPermissions, mergeRefusal, ownersMergeWord, retroPermissions, SHUTTLE_PERMISSIONS } from "./permissions";
import { AGENT_TOOLS, automationPrompt, ingestPrompt, SHUTTLE_TOOLS, shuttlePrompt, taskPrompt } from "./prompts";
import { findLiveRun, getRun, hasLiveRuns, initRuns, listRuns, noteText, readTranscript, sendMessage, sendNote, startRun, stopRun, subscribe, type RunInit } from "./runs";
import * as store from "./store";
import { DATA, HttpError } from "./store";
import { readTelemetry, track } from "./telemetry";
import { compact, usageRows } from "./usage";
import { BOARD_GROUPS, CACHE_COLD_MS, carriesOnAt, EFFORTS, isClosed, MODELS, ownerText, type Automation, type BoardRow, type Config, type Override, type RunMeta, type RunSpec, type Snapshot, type Task, type TaskDetail, type TaskSummary } from "./types";

const PORT = Number(process.env.PORT) || 4400;
const PROD = process.env.NODE_ENV === "production";
const bad = (msg: string, status = 400): never => {
  throw new HttpError(status, msg);
};

// ---------- change signal (/api/events) ----------

const encoder = new TextEncoder();
const listeners = new Set<(chunk: string) => void>();
let notifyTimer: ReturnType<typeof setTimeout> | undefined;

/** Debounced 250 ms: every browser refetches its snapshot. */
function notify() {
  clearTimeout(notifyTimer);
  notifyTimer = setTimeout(() => {
    for (const send of listeners) send("data: changed\n\n");
  }, 250);
}

function sse(req: Request, start: (send: (chunk: string) => void, close: () => void) => () => void): Response {
  server.timeout(req, 0);
  let cleanup = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let open = true;
      const send = (chunk: string) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          open = false;
        }
      };
      const ping = setInterval(() => send(": ping\n\n"), 20_000);
      const close = () => {
        if (!open) return;
        open = false;
        clearInterval(ping);
        try {
          controller.close();
        } catch {}
      };
      const stop = start(send, close);
      cleanup = () => {
        open = false;
        clearInterval(ping);
        stop();
      };
      req.signal.addEventListener("abort", cleanup);
    },
    cancel() {
      cleanup();
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" },
  });
}

// ---------- watcher ----------

const projectTimers = new Map<string, ReturnType<typeof setTimeout>>();

function startWatcher() {
  watch(DATA, { recursive: true }, (_event, filename) => {
    if (!filename) return;
    const parts = String(filename).split(sep);
    const name = parts[parts.length - 1]!;
    // Run records, git internals and temporary write files are not data changes.
    if (parts[0] === "runs" || parts[0] === ".git" || name.includes(".tmp-") || name === "server.log" || name === ".DS_Store") return;
    notify();
    scheduleBackup();
    // The generated indexes follow any change to the project's files, and write only when they differ.
    if (parts[0] === "projects" && name !== "MEMORY.md" && name !== "GRAPH.md" && store.isSlug(parts[1])) {
      const slug = parts[1]!;
      clearTimeout(projectTimers.get(slug));
      projectTimers.set(slug, setTimeout(() => {
        projectTimers.delete(slug);
        try {
          store.rebuildMemoryIndex(slug);
          store.writeGraph(slug);
        } catch (e) {
          console.error(`indexes for ${slug}:`, (e as Error).message);
        }
      }, 300));
    }
  });
}

// ---------- change tracking ----------

type TaskSnap = Pick<Task, "status" | "priority" | "due" | "title" | "repo" | "parent">;
interface Baseline {
  takenAt: string;
  tasks: Map<string, TaskSnap>;
}

function snapshotTasks(): Baseline {
  const tasks = new Map<string, TaskSnap>();
  for (const slug of store.listProjectSlugs()) {
    for (const t of store.listTasks(slug)) {
      tasks.set(`${slug}/${t.id}`, { status: t.status, priority: t.priority, due: t.due, title: t.title, repo: t.repo, parent: t.parent });
    }
  }
  return { takenAt: store.nowIso(), tasks };
}

/**
 * Diffs every task against the baseline and writes what changed onto the timelines. A task in `skip`
 * keeps its old snapshot, so the live run that owns it signs its change when that run ends.
 */
function recordChanges(before: Baseline, by: string, runId: string | undefined, skip: Set<string>): Baseline {
  const after = snapshotTasks();
  const suffix = runId ? ` · run ${runId}` : "";
  for (const [key, now] of after.tasks) {
    const [slug, id] = key.split("/") as [string, string];
    const was = before.tasks.get(key);
    if (was && skip.has(key)) {
      after.tasks.set(key, was);
      continue;
    }
    const log = store.readTimeline(slug, id);
    if (!was) {
      if (!log.some((e) => e.type === "created")) store.appendEvent(slug, id, { by, type: "created", detail: runId ? `run ${runId}` : "" });
      continue;
    }
    // The owner (or the session itself) may already have logged the same change during the run.
    const logged = (type: string, prefix: string, value: string) =>
      log.some((e) => e.type === type && e.time > before.takenAt && e.detail.startsWith(prefix) && e.detail.includes(`-> ${value}`));
    if (was.status !== now.status && !logged("status", "", now.status))
      store.appendEvent(slug, id, { by, type: "status", detail: `${was.status} -> ${now.status}${suffix}` });
    for (const f of store.TRACKED_FIELDS) {
      const a = was[f] || "none", b = now[f] || "none";
      if (a !== b && !logged("field", `${f}:`, b)) store.appendEvent(slug, id, { by, type: "field", detail: `${f}: ${a} -> ${b}${suffix}` });
    }
  }
  // A skipped task's change may already be logged, by the owner say, since the older baseline was taken.
  return skip.size ? { ...after, takenAt: before.takenAt } : after;
}

/** Live runs whose task changes are tracked. */
const tracked = new Map<string, RunMeta>();
let baseline: Baseline | undefined;

/** A task's Threads that still have a run record. */
const threadsOf = (slug: string, taskId: string, log?: ReturnType<typeof store.readTimeline>) =>
  store.threadsOf(slug, taskId, log).flatMap((t) => (t.run ? [{ ...t, run: t.run }] : []));

/** A Thread signs with its address; every other session that edits data files signs as claude. */
const author = (m: RunMeta) =>
  m.kind !== "task" ? "claude" : threadsOf(m.project!, m.taskId!).find((t) => t.run.id === m.id)?.address ?? "agent";

/** The Shuttle signs its own changes; shell commands edit no task. */
const isTracked = (m: RunMeta) => !m.spec.shell && m.kind !== "shuttle";

/**
 * Every start and resume. Overlapping runs share one baseline; a run's end skips the tasks of the other
 * live Threads, so each Thread signs its own task's changes, and any other change goes to the run that ends.
 */
function runStarted(m: RunMeta) {
  track({ src: "server", ev: "run.start", run: m.id, kind: m.kind, project: m.project, taskId: m.taskId });
  if (isTracked(m) && tracked.set(m.id, m).size === 1) baseline = snapshotTasks();
}

/** Every finish, resumes included: logs what changed in the tasks, and a Thread's finish with what it wrote. */
function runFinished(m: RunMeta, lines: Record<string, any>[]) {
  track({
    src: "server", ev: "run.end", run: m.id, kind: m.kind, project: m.project, taskId: m.taskId,
    status: m.status, turns: m.turns, costUsd: m.costUsd, peakContext: m.peakContext,
  });
  if (!isTracked(m)) return;
  const by = author(m);
  tracked.delete(m.id);
  const alone = tracked.size === 0;
  const others = new Set([...tracked.values()].filter((r) => r.kind === "task").map((r) => `${r.project}/${r.taskId}`));
  others.delete(`${m.project}/${m.taskId}`);  try {
    if (baseline) baseline = recordChanges(baseline, by, alone ? m.id : undefined, others);
  } finally {
    if (alone) baseline = undefined;
  }
  if (m.kind !== "task" || !m.project || !m.taskId || !store.readTask(m.project, m.taskId)) return;
  // What it wrote, from the edits it made in the project: tasks/T-006.log.md is T-006, memory/x.md is x.
  const dir = store.projectDir(m.project) + sep;
  const written = new Set<string>();
  for (const l of lines) {
    for (const c of l.type === "assistant" && Array.isArray(l.message?.content) ? l.message.content : []) {
      const file = String(c?.input?.file_path ?? c?.input?.notebook_path ?? "");
      if (c?.type !== "tool_use" || !/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(c.name) || !file.startsWith(dir)) continue;
      const [folder, name = ""] = file.slice(dir.length).split(sep);
      written.add(folder === "artifacts" ? name : name.replace(/(\.log)?\.md$/, ""));
    }
  }
  for (const generated of ["", "MEMORY"]) written.delete(generated);
  const detail = `${m.status}${written.size ? ` · wrote ${[...written].join(", ")}` : ""} · run ${m.id}`;
  store.appendEvent(m.project, m.taskId, { by, type: "run", detail });
}

// ---------- actions ----------

const firstLine = (text: string, n: number) => (text.trim().split("\n")[0] ?? "").trim().slice(0, n);

function readerSpec(cfg: Config, cwd: string): RunSpec {
  return {
    cwd,
    permissionMode: cfg.reader.permissionMode,
    allowedTools: cfg.reader.allowedTools,
    disallowedTools: cfg.reader.disallowedTools,
    settings: configDenied(DATA),
    ...(cfg.reader.model ? { model: cfg.reader.model } : {}),
  };
}

function readableProject(slug: string) {
  if (!existsSync(store.projectDir(slug))) bad("no such project", 404);
  const p = store.readProject(slug);
  if (p.error) bad(p.error, 409);
  return p;
}

/** One run at a time per automation: starting it again returns the run in progress. */
async function runAutomation(a: Automation): Promise<RunMeta> {
  const p = a.project ? readableProject(a.project) : undefined;
  const existing = findLiveRun((m) => m.kind === "automation" && m.title === a.name);
  if (existing) return existing;
  const init: RunInit = { kind: "automation", title: a.name, ...(p ? { project: p.slug } : {}) };
  const cwd = p ? store.projectDir(p.slug) : DATA;
  if (a.kind === "command") return startRun(init, { cwd, shell: true, permissionMode: "", allowedTools: [] }, a.run);
  const cfg = store.loadConfig();
  // The charter's retro also reads usage and telemetry, and its end starts the Shuttle's daily turn.
  const retro = cfg.charter?.retro === a.id;
  // Its scoreboard counts from the last finished retro's creation, so a retro that starts late drops no
  // run; the first one counts a day. Not its startedAt: its run.start event is logged at createdAt, and
  // the telemetry report drops a run whose start falls before the window.
  const since = listRuns().find((m) => m.title === a.name && m.kind === "automation" && m.status === "done")?.createdAt ?? "1";
  const spec = readerSpec(cfg, cwd);
  return startRun(init, retro ? { ...spec, ...retroPermissions(cfg.reader) } : spec, automationPrompt(cfg, a.run, p, retro ? since : undefined),
    retro ? () => { dailyTurn = true; wakeShuttle(); } : undefined);
}

const needText = (v: unknown, what = "text"): string =>
  typeof v === "string" && v.trim() ? v.trim() : bad(`${what} must not be empty`);

async function ingest(textIn: unknown, slugIn?: unknown): Promise<RunMeta> {
  const text = needText(textIn);
  const p = slugIn ? readableProject(store.checkSlug(slugIn)) : undefined;
  // The original is on disk before anything else can fail.
  const file = store.saveInbox(text);
  const cfg = store.loadConfig();
  return startRun(
    { kind: "ingest", title: `Ingest: ${firstLine(text, 60)}`, ...(p ? { project: p.slug } : {}) },
    readerSpec(cfg, DATA), ingestPrompt(cfg, text, p),
    (m) => {
      if (m.status === "done") store.archiveInbox(file);
    },
  );
}

const ADR_FILE = /^docs\/adr\/(\d{4})-/m;
/** The ADR number each Thread was given, by run id; it is held while the run is live. */
const adrHeld = new Map<string, number>();

function delegate(slug: string, taskId: string, body: { repoPath?: unknown; instructions?: unknown; worktree?: unknown; model?: unknown; effort?: unknown }, by = "me"): RunMeta {
  // Any caller but the owner is taken for the Shuttle, which starts a Thread only while answering a
  // message in which the owner asked for it (ADR 0027), or, woken, one they approved in advance (ADR 0032),
  // or under the charter (ADR 0036).
  // A PR takes one rebase or fix-up Thread at a time, whoever starts it: a second reaches the same tree,
  // pushes nothing and holds a charter slot other PRs wait on (ADR 0059).
  const prsOf = (s = ""): string[] => /^(?:fix up|rebase) PR #\d+(?: and PR #\d+)*/i.exec(s.trim())?.[0].match(/\d+/g) ?? [];
  const prs = prsOf(typeof body.instructions === "string" ? body.instructions : "");
  const twin = prs.length ? findLiveRun((m) => m.kind === "task" && m.project === slug && prsOf(m.purpose).some((n) => prs.includes(n))) : undefined;
  if (twin) bad(`run ${twin.id} (${twin.title.split(":")[0]}, "${twin.purpose}") is already on that PR; start this when it ends`, 409);
  const charter = by !== "me" && shuttleMayStart(slug, taskId, by === "loom");
  const p = readableProject(slug);
  const tasks = store.listTasks(slug);
  const task = tasks.find((t) => t.id === taskId) ?? bad("no such task", 404);
  // Without a path, the task's codebase as the board picks it; a project with none gets a document Thread in its directory.
  const registered = p.repos.find((r) => r.name === task.repo) ?? p.repos[0];
  const repoPath = store.checkRepoPath(body.repoPath ?? registered?.path ?? store.projectDir(slug));
  const cfg = store.loadConfig();
  const wantWorktree = typeof body.worktree === "boolean" ? body.worktree : cfg.agent.useWorktree;
  const useWorktree = wantWorktree && existsSync(join(repoPath, ".git"));
  const instructions = typeof body.instructions === "string" ? body.instructions : undefined;
  const override = { model: MODELS.find((m) => m.value === body.model)?.value, effort: EFFORTS.find((e) => e === body.effort) };

  const perms = slug === LOOM_PROJECT
    ? loomThreadPermissions(store.APP_ROOT, DATA)
    : { permissionMode: cfg.agent.permissionMode, allowedTools: cfg.agent.allowedTools, settings: configDenied(DATA) };
  // A worktree branches from the remote's default branch, fetched first: Claude Code's own fetch gives
  // up after a few seconds, and a Thread built on a stale main overlaps work already merged.
  if (useWorktree) Bun.spawnSync(["git", "fetch", "origin"], { cwd: repoPath, timeout: 30_000, stdout: "ignore", stderr: "ignore" });
  const worktree = useWorktree ? `dash-${taskId.toLowerCase()}-${store.randomId(4)}` : undefined;
  // A Thread asked to fix up or rebase an open PR starts on that PR's head, detached, because the Thread
  // that built it may still hold its branch in a worktree; the brief has it push with HEAD:<branch>.
  const fixPr = useWorktree ? /^(?:fix up|rebase) PR #(\d+)\b/i.exec(instructions?.trim() ?? "")?.[1] : undefined;
  const view = fixPr ? Bun.spawnSync(["gh", "pr", "view", fixPr, "--json", "state,headRefName"], { cwd: repoPath, timeout: 30_000 }) : undefined;
  const head = view?.exitCode === 0 ? JSON.parse(view.stdout.toString()) : {};
  const prBranch: string | undefined = head.state === "OPEN" ? head.headRefName : undefined;
  // Claude Code's own worktree refuses every edit in the main checkout, and so its task's files when the
  // data folder lies in the repository, as Loom's does: Loom makes that worktree itself, alike, and any
  // worktree on a PR's head, which Claude Code's own cannot start from.
  const ownWorktree = worktree && (prBranch || DATA.startsWith(repoPath + sep)) ? join(repoPath, ".claude", "worktrees", worktree) : undefined;
  if (ownWorktree) {
    const from = prBranch ? ["--detach", ownWorktree, `origin/${prBranch}`] : ["-b", `worktree-${worktree}`, ownWorktree, "origin/HEAD"];
    if (Bun.spawnSync(["git", "worktree", "add", "-q", ...from], { cwd: repoPath }).exitCode) bad(`could not make the worktree ${ownWorktree}`);
  }
  const settings = { ...perms.settings, ...(worktree && !ownWorktree ? { worktree: { baseRef: "fresh" } } : {}) };
  // Loom picks the Thread's ADR number, free on main, on every open PR and among live Threads, because
  // Threads started minutes apart cannot see each other's numbers before either opens its PR.
  const onMain = useWorktree ? Bun.spawnSync(["git", "ls-tree", "--name-only", "origin/HEAD", "docs/adr/"], { cwd: repoPath }).stdout.toString() : "";
  let adr: string | undefined;
  if (ADR_FILE.test(onMain)) {
    const open = Bun.spawnSync(["gh", "pr", "list", "--state", "open", "--json", "files", "-q", ".[].files[].path"], { cwd: repoPath, timeout: 30_000 }).stdout.toString();
    const taken = new Set([...`${onMain}\n${open}`.matchAll(new RegExp(ADR_FILE, "gm"))].map((m) => Number(m[1])));
    for (const [id, n] of adrHeld) if (findLiveRun((m) => m.id === id)) taken.add(n);
    let n = 1;
    while (taken.has(n)) n++;
    adr = String(n).padStart(4, "0");
  }

  const spec: RunSpec = {
    cwd: ownWorktree ?? repoPath,
    // dontAsk refuses even a listed read like `ls` or `head` outside the working directories, so a Thread
    // on Loom gets both its folders; its writes still follow the Edit rules and the sandbox.
    addDirs: [store.projectDir(slug), ...(slug === LOOM_PROJECT ? [store.APP_ROOT, DATA] : [])],
    pluginDirs: [join(import.meta.dir, "..", "plugins", "thread")],
    permissionMode: perms.permissionMode,
    allowedTools: perms.allowedTools,
    ...(Object.keys(settings).length ? { settings } : {}),
    ...(cfg.agent.model ? { model: cfg.agent.model } : {}),
    ...(worktree && !ownWorktree ? { worktree } : {}),
  };
  const prompt = taskPrompt({
    project: p, task, instructions, worktree: useWorktree, prBranch, adr,
    ancestors: store.ancestorsOf(tasks, taskId),
    siblings: task.parent ? tasks.filter((t) => t.parent === task.parent && t.id !== taskId) : [],
  });
  const purpose = instructions ? firstLine(instructions, 200) : undefined;
  const run = startRun({ kind: "task", title: `${taskId}: ${task.title}`, project: slug, taskId, ...(purpose ? { purpose } : {}), ...(charter ? { charter } : {}) }, spec, prompt, undefined, override);
  if (adr) adrHeld.set(run.id, Number(adr));
  const repo = p.repos.find((r) => r.path === repoPath);
  const patched = store.patchTask(slug, taskId, { status: "in-progress", run: run.id, ...(repo ? { repo: repo.name } : {}) }, by);
  store.appendEvent(slug, taskId, { by, type: "run", detail: `started in ${repo?.name ?? repoPath} · run ${run.id}` });
  // The start is already logged; keep it out of the run's diff.
  baseline?.tasks.set(`${slug}/${taskId}`, {
    status: patched.status, priority: patched.priority, due: patched.due, title: patched.title, repo: patched.repo, parent: patched.parent,
  });
  return run;
}

/**
 * A note goes on the task's timeline first, then into every running Thread of the task, or the one
 * it names, at its next step. Only the owner's note starts a session: it resumes the latest ended
 * Thread while its cache is warm, and starts the next Thread in the same directory when it is cold.
 */
function note(slug: string, taskId: string, body: { text?: unknown; thread?: unknown }, owner: boolean): { delivered: number; run?: RunMeta } {
  if (!store.readTask(slug, taskId)) bad("no such task", 404);
  const text = needText(body.text);
  if (!owner && text.split(/\s+/).length > 100) bad("a note is at most 100 words; name a file for the rest");
  const thread = typeof body.thread === "string" && body.thread ? body.thread : undefined;
  const threads = threadsOf(slug, taskId).filter((t) => !thread || t.address === thread);
  if (thread && !threads.length) bad(`no Thread ${thread} on this task`, 404);
  const by = owner ? "me" : "agent";
  store.appendEvent(slug, taskId, { by, type: "note", detail: thread ?? "", body: text });
  const delivered = threads.filter((t) => sendNote(t.run.id, noteText(by, text))).length;
  const last = threads.at(-1);
  if (delivered || !owner || !last || last.run.status === "queued" || last.run.status === "running") return { delivered };
  // The note is on the timeline after the Thread's last result, so the resume or the brief carries it.
  if (last.run.endedAt && Date.now() - Date.parse(last.run.endedAt) < CACHE_COLD_MS && last.run.sessionId)
    return { delivered: 1, run: sendMessage(last.run.id, "") };
  const run = delegate(slug, taskId, {
    repoPath: last.run.sessionCwd ?? last.run.spec.cwd, worktree: false,
    instructions: `You continue ${last.address} in its working directory and branch. Check the directory and git history before repeating anything.`,
  });
  return { delivered: 1, run };
}

const indent = (text: string) => text.split("\n").map((l) => `  ${l}`);
const cut = (text: string, n: number) => (text.length > n ? `${text.slice(0, n)}…` : text);

/**
 * Unblock: back to in-progress if the task has had a Thread, else todo. On a task a Thread blocked,
 * Unblock is Continue: the owner's note carries on the work (threads/states.md).
 */
function unblock(slug: string, taskId: string, text: unknown, owner: boolean) {
  if (store.readTask(slug, taskId)?.status !== "blocked") bad("the task is not blocked", 409);
  const by = store.readTimeline(slug, taskId).findLast((e) => e.type === "status" && /-> blocked\b/.test(e.detail))?.by ?? "";
  const words = typeof text === "string" ? text.trim() : "";
  const hadThread = threadsOf(slug, taskId).length > 0;
  if (!/^T-\d+\.\d+$/.test(by)) return store.patchTask(slug, taskId, { status: hadThread ? "in-progress" : "todo", comment: words }, "me");
  store.patchTask(slug, taskId, { status: "in-progress" }, "me");
  return note(slug, taskId, { text: words || "Continue from where you stopped; check the directory and git history first." }, owner);
}

/**
 * The Threads board, a view over task status and Thread state in four groups (threads/states.md):
 * waiting on human (blocked on a human, and review), working (a live Thread, one row each), ready
 * (todo, not blocked) and waiting on task. By priority, then due date. Derived on every call.
 */
function board(): BoardRow[] {
  const rows: BoardRow[] = [];
  const all = store.listProjectSlugs().flatMap((slug) => {
    const tasks = store.listTasks(slug);
    return tasks.filter((t) => !isClosed(t.status)).map((t) => ({ slug, t, tasks }));
  });
  all.sort((a, b) => a.t.priority.localeCompare(b.t.priority) || (a.t.due ?? "9999").localeCompare(b.t.due ?? "9999"));
  for (const { slug, t, tasks } of all) {
    const log = store.readTimeline(slug, t.id);
    const threads = threadsOf(slug, t.id, log);
    const block = store.blockOf(slug, t, tasks, log, threads);
    // The project itself, T-000, is on the board only while it asks the owner (as when Loom cannot run a new main).
    if (t.id === "T-000" && block?.on !== "human") continue;
    const last = threads.at(-1);
    const row = { project: slug, taskId: t.id, title: t.title, ...(last ? { address: last.address, runId: last.run.id } : {}) };
    const working = threads.filter(({ run }) => run.status === "running" || run.status === "queued");
    for (const { address, run } of working) {
      const detail = run.waitingUntil
        ? carriesOnAt(run.waitingUntil)
        : run.status === "running" ? `${run.turns} turns · ${compact(run.peakContext ?? 0)} context` : "waiting for a free slot";
      rows.push({ ...row, group: "Working", state: run.status as "running" | "queued", detail, address, runId: run.id });
    }
    if (block?.on === "human") rows.push({ ...row, group: "Waiting on human", state: block.state, detail: block.detail });
    else if (t.status === "review") {
      const report = firstLine(log.findLast((e) => e.type === "comment")?.body.replace(/^#.*$/gm, "") ?? "", 160);
      rows.push({ ...row, group: "Waiting on human", state: "review", detail: report });
    } else if (working.length) continue;
    else if (block) rows.push({ ...row, group: "Waiting on task", state: "blocked", detail: block.detail });
    else if (t.status === "todo") rows.push({ ...row, group: "Ready", state: "todo", detail: firstLine(t.excerpt, 160) });
  }
  return rows.sort((a, b) => BOARD_GROUPS.indexOf(a.group) - BOARD_GROUPS.indexOf(b.group));
}

/** Open work for the Shuttle: the board, one line per task, those needing the owner first, capped. */
function ledger(): string[] {
  const tasks = new Map<string, BoardRow[]>();
  for (const r of board()) tasks.set(`${r.project}/${r.taskId}`, [...(tasks.get(`${r.project}/${r.taskId}`) ?? []), r]);
  const lines = [...tasks.values()].map((rows) => {
    const states = rows.map((r) => `${r.address ? `${r.address} ` : ""}${r.state}${r.detail ? ` "${cut(r.detail, 100)}"` : ""}`);
    return `${rows[0]!.taskId} ${rows[0]!.project} "${rows[0]!.title}" · ${states.join("; ")}`;
  });
  return lines.length > 20 ? [...lines.slice(0, 19), `…and ${lines.length - 19} more on the board`] : lines;
}

/**
 * The past Shuttle sessions, newest first, each with the owner's first message and the tasks it
 * signed on their timelines. With SHUTTLE.md this is the Shuttle's memory; nothing is summarised.
 */
function writeShuttleSessions() {
  const signed: { time: string; task: string }[] = [];
  for (const slug of store.listProjectSlugs()) {
    for (const id of store.listTaskIds(slug)) {
      for (const e of store.readTimeline(slug, id)) if (e.by === "shuttle") signed.push({ time: e.time, task: `${slug}/${id}` });
    }
  }
  const lines = listRuns().filter((r) => r.kind === "shuttle").slice(0, 50).map((r) => {
    const end = r.endedAt ?? store.nowIso();
    const wrote = [...new Set(signed.filter((e) => e.time >= r.createdAt && e.time <= end).map((e) => e.task))];
    return `shuttle@${r.createdAt.slice(0, 16)}  "${r.title.replace(/^Shuttle: /, "")}"  wrote ${wrote.join(", ") || "nothing"}`;
  });
  store.writeAtomic(join(DATA, "SESSIONS.md"), `# Shuttle sessions\n\nGenerated by Loom, newest first: when each began, the owner's first message, the tasks it wrote.\n\n${lines.join("\n")}\n`);
}

/**
 * The Shuttle is a run resumed message by message while its prompt cache is warm. A message after
 * an idle hour starts a fresh session instead, opened with a hand-over that code writes from the
 * files: standing instructions, open work and the last exchanges (rules R2 and R3).
 */
function talkToShuttle(textIn: unknown, fresh: unknown, override: Override, wake = false): RunMeta {
  // Woken, the Shuttle gets Loom's lines and no words from the owner after the "---".
  const text = wake ? "" : needText(textIn);
  const cfg = store.loadConfig();
  const last = getRun(store.loadState().shuttle ?? "");
  if (last && (last.status === "queued" || last.status === "running")) {
    // A merge that happened while a turn started is kept for the next turn and told now, never lost.
    const busy = last.waitingUntil ? `the Shuttle hit the ${carriesOnAt(last.waitingUntil)}` : "the Shuttle is still answering";
    bad(mergedOnWord.length ? `${busy}; it hears on its next turn: ${mergedOnWord.join(" ")}` : `${busy}, so Loom did nothing with your message`, 409);
  }
  writeShuttleSessions();
  const ended = listRuns().filter((r) => r.kind !== "shuttle" && r.endedAt && r.endedAt > (last?.endedAt ?? "")).slice(0, 10);
  // The task Loom restarted for counts as one whose Thread ended, so its approved follow-on may start now.
  const restarted = wake ? restartedFor : undefined;
  woken = wake ? [...ended.filter((r) => r.kind === "task").map((r) => `${r.project}/${r.taskId}`), ...(restarted ? [restarted] : [])] : undefined;
  const daily = wake && dailyTurn;
  if (wake) [dailyTurn, restartedFor] = [false, undefined];
  const news = [
    ...(ended.length ? ["Since your last reply these runs ended:"] : []),
    ...ended.map((r) => `- run ${r.id} (${r.kind}, "${r.title}") ${r.status}${r.error ? `: ${firstLine(r.error, 200)}` : ""}`),
    ...(restarted ? [`Loom restarted on ${git("rev-parse", "--short", "HEAD")}, merged for ${restarted}: Threads started now run on it.`] : []),
    ...mergedOnWord.splice(0),
    ...(daily ? [`The owner has not written: the retro ended, so this is the daily turn${new Date().getDay() === 1 ? ", on a Monday" : ""}.`]
      : wake ? [`The owner has not written: Loom woke you because ${restarted ? "it restarted on merged code" : "these Threads ended"}.`] : []),
  ];
  const cold = !last?.endedAt || Date.now() - Date.parse(last.endedAt) > CACHE_COLD_MS;
  if (last?.sessionId && fresh !== true && !cold) return sendMessage(last.id, [...news, "---", text].join("\n"), override);

  const notebook = (store.readText(join(DATA, "SHUTTLE.md")) ?? "").trim().split("\n").slice(0, 40).join("\n");
  const exchanges: { me: string; shuttle: string }[] = [];
  for (const l of last ? readTranscript(last.id) : []) {
    if (l.type === "dash_prompt" || l.type === "dash_user") exchanges.push({ me: ownerText(String(l.text ?? "")), shuttle: "" });
    else if (l.type === "result" && exchanges.length) exchanges[exchanges.length - 1]!.shuttle = String(l.result ?? "");
  }
  const work = ledger();
  const earlier = exchanges.slice(-3).flatMap((x) => [...indent(`me: ${cut(x.me, 600)}`), ...indent(`Shuttle: ${cut(x.shuttle, 600)}`)]);
  // Every context line is indented, so the first bare "---" line is where the owner's words start.
  const envelope = [
    `Loom: ${store.nowIso()}`,
    ...(notebook ? ["Standing instructions (SHUTTLE.md):", ...indent(notebook)] : []),
    "Open work:", ...(work.length ? indent(work.join("\n")) : ["  none"]),
    ...(earlier.length ? ["The last exchanges before this conversation, verbatim:", ...earlier] : []),
    ...(wake ? news.map((l) => `  ${l}`) : []),
    "---", text,
  ].join("\n");

  const spec: RunSpec = {
    cwd: DATA,
    ...SHUTTLE_PERMISSIONS,
    mcpConfig: JSON.stringify({ mcpServers: { loom: { type: "http", url: `http://127.0.0.1:${PORT}/api/mcp` } } }),
    systemPrompt: shuttlePrompt(cfg),
    ...(cfg.shuttleModel ? { model: cfg.shuttleModel } : {}),
  };
  const run = startRun({ kind: "shuttle", title: `Shuttle: ${firstLine(text, 100) || (daily ? "Daily turn" : restarted ? "Loom restarted" : "Threads ended")}` }, spec, envelope, undefined, override);
  store.saveState({ shuttle: run.id });
  return run;
}

/** The tasks whose Threads ending woke the Shuttle's current turn; undefined in a turn the owner began. */
let woken: string[] | undefined;
/** The charter's retro ended: the Shuttle's next woken turn is the daily turn (ADR 0036). */
let dailyTurn = false;
/** The task whose merge this server started on: the Shuttle's next woken turn names the commit (ADR 0044). */
let restartedFor: string | undefined;

/**
 * A Thread's end that needs the Shuttle gives it a turn of its own, and so do the charter's retro and a
 * restart on merged code. Other ends wait for one of those, or for no Thread to be live and no merge
 * pending, and then share one turn. One that ends mid-turn waits for the turn to finish (ADR 0032, 0051).
 */
function wakeShuttle() {
  const last = getRun(store.loadState().shuttle ?? "");
  if (last && (last.status === "queued" || last.status === "running")) return;
  const ended = listRuns().filter((r) => r.kind === "task" && r.endedAt && r.endedAt > (last?.endedAt ?? ""));
  const quiet = !merging && !findLiveRun((r) => r.kind === "task");
  if (!dailyTurn && !restartedFor && !(ended.length && (quiet || ended.some(needsShuttle)))) return;
  talkToShuttle("", false, {}, true);
}

/**
 * An end the Shuttle must act on now (ADR 0051): the run failed or was stopped, its task asks a question
 * (the Thread's, or Loom's on a refused merge), a review asked for changes, or one approved where no merge
 * rule runs, or a follow-on the owner approved waits on its task. An approve on Loom's own project is left
 * to the merge rule, whose refusal asks and whose merge restarts Loom, and both wake the Shuttle.
 */
function needsShuttle(r: RunMeta): boolean {
  if (r.status !== "done" || !r.project || !r.taskId) return true;
  const since = store.readTimeline(r.project, r.taskId).filter((e) => e.time >= r.createdAt);
  if (since.some((e) => e.type === "question" || (e.type === "review" && (e.detail === "changes" || r.project !== LOOM_PROJECT)))) return true;
  // A follow-on waiting on this task, approved by the owner and not started since.
  return store.listTasks(r.project).some((t) => {
    if (!t.after?.some((a) => a === r.taskId || a === `${r.project}/${r.taskId}`)) return false;
    const log = store.readTimeline(r.project!, t.id);
    const approved = log.findLastIndex((e) => e.type === "run" && e.detail.startsWith("approved"));
    const started = log.findLastIndex((e) => e.type === "run" && e.detail.startsWith("started"));
    return approved > started;
  });
}

/**
 * On the charter's project, a build or fix-up Thread that ended reporting one PR gets its review from
 * Loom, within the charter's limits, rather than from a Shuttle woken to start it (ADR 0051). Only its
 * own PR: open, and pushed from its HEAD, so a report naming another task's PR starts
 * no review that could merge it here. A start the charter refuses is kept in `refusedReviews` and tried
 * again once it allows (ADR 0058), since no Shuttle turn may come to start it.
 */
/**
 * Ended runs whose end has not yet reached `startReview`. The restart on main runs first and exits once no
 * run is live, which a Thread's end just made true; it hands these to the next server (ADR 0060).
 */
const unreviewed = new Set<string>();

async function startReview(m: RunMeta) {
  if (m.kind !== "task" || m.status !== "done" || !m.project || !m.taskId || /^review PR #/i.test(m.purpose ?? "")) return;
  if (m.project !== store.loadConfig().charter?.project) return;
  const since = store.readTimeline(m.project, m.taskId).filter((e) => e.time >= m.createdAt);
  const prs = new Set(since.findLast((e) => e.type === "comment" && e.by === author(m))?.body.match(PR_URL) ?? []);
  if (prs.size !== 1 || since.some((e) => e.type === "question")) return;
  const url = [...prs][0]!;
  const n = url.split("/").pop();
  try {
    const read = await gh("pr", "view", url, "--json", "state,headRefName");
    // A retry whose PR GitHub could not read stays on `refusedReviews` for the next tick; a read one leaves it.
    if (read === undefined) return;
    store.saveState({ refusedReviews: store.loadState().refusedReviews?.filter((id) => id !== m.id) });
    const pr = JSON.parse(read);
    // Its own PR is one whose branch, as last pushed, is its HEAD. Not its local branch's name: a build pushes
    // HEAD:<branch> from its worktree's branch, and a fix-up from a detached HEAD.
    const heads = Bun.spawnSync(["git", "rev-parse", "HEAD", `refs/remotes/origin/${pr.headRefName}`], { cwd: m.sessionCwd ?? m.spec.cwd });
    const [head, pushed] = heads.stdout.toString().split("\n");
    if (pr.state !== "OPEN" || heads.exitCode !== 0 || head !== pushed) return;
    delegate(m.project, m.taskId, { instructions: `review PR #${n}` }, "loom");
  } catch (e) {
    if (e instanceof HttpError && e.status === 403)
      store.saveState({ refusedReviews: [...new Set([...(store.loadState().refusedReviews ?? []), m.id])] });
    console.error(`review of ${m.project}/${m.taskId}:`, (e as Error).message);
  }
}

/**
 * On the minute tick, the reviews the charter refused start once today's spend is under the budget, so a
 * new day's budget picks them up. One whose task had a Thread since, the owner's or the Shuttle's, or that is
 * no longer on the charter's project, is dropped; `startReview` takes the rest off once it reads their PR.
 */
async function retryRefusedReviews() {
  const ids = store.loadState().refusedReviews ?? [];
  const charter = store.loadConfig().charter;
  if (!ids.length || !charter || charterSpentToday() >= charter.dailyUsd) return;
  const due = ids.map(getRun).filter((m): m is RunMeta => m?.project === charter.project &&
    !listRuns().some((r) => r.kind === "task" && r.project === m.project && r.taskId === m.taskId && r.createdAt > m.createdAt));
  store.saveState({ refusedReviews: due.map((m) => m.id) });
  for (const m of due) await startReview(m);
}

/**
 * Without the owner's token a start is the Shuttle's. On the charter's project it is allowed in any
 * turn while today's charter spend is less than the budget and fewer than the cap are live (ADR 0036);
 * true marks it a charter run. Elsewhere: in a turn the owner began, or, woken, for a task the owner
 * approved in advance that waits on one whose Thread woke it (ADR 0032). The thread tool records an
 * approval only in a turn the owner began, and the next start spends it.
 */
function shuttleMayStart(slug: string, taskId: string, byLoom: boolean): boolean {
  if (!byLoom && getRun(store.loadState().shuttle ?? "")?.status !== "running") bad("the Shuttle starts a Thread only while answering the owner", 403);
  const charter = store.loadConfig().charter;
  if (charter?.project === slug) {
    if (failedRestart) bad(`the charter's starts stop until Loom restarts: the merge for ${failedRestart} did not boot`, 403);
    const runs = listRuns().filter((r) => r.charter);
    const spent = charterSpentToday();
    if (spent >= charter.dailyUsd)
      bad(`over the charter's budget: $${spent.toFixed(2)} of $${charter.dailyUsd} spent today; only the owner can start more today`, 403);
    if (runs.filter((r) => r.status === "queued" || r.status === "running").length >= charter.threads)
      bad(`the charter's ${charter.threads} Threads are all running; start this one when one ends`, 403);
    return true;
  }
  if (!woken) return false;
  const log = store.readTimeline(slug, taskId);
  const approved = log.findLastIndex((e) => e.type === "run" && e.detail.startsWith("approved"));
  const started = log.findLastIndex((e) => e.type === "run" && e.detail.startsWith("started"));
  const waitsOnWoken = (store.readTask(slug, taskId)?.after ?? []).some((a) => woken!.includes(a.includes("/") ? a : `${slug}/${a}`));
  if (approved < 0 || approved < started || !waitsOnWoken)
    bad("woken, the Shuttle starts only a Thread the owner approved to follow one that ended", 403);
  return false;
}

/**
 * Today's charter cost: the runs started under the charter, plus every woken Shuttle turn, one with no
 * words from the owner after its "---" (ADR 0051). The budget is checked against it and Settings shows it.
 */
function charterSpentToday(): number {
  const isToday = (at: string) => store.today(new Date(at)) === store.today();
  let spent = 0;
  for (const r of listRuns()) {
    if (r.charter && isToday(r.createdAt)) spent += r.costUsd;
    if (r.kind !== "shuttle" || !r.usage?.some((u) => isToday(u.at))) continue;
    const prompts = readTranscript(r.id).filter((l) => l.type === "dash_prompt" || l.type === "dash_user");
    const wokenAt = new Set(prompts.filter((l) => !ownerText(String(l.text ?? "")).trim()).map((l) => l.time));
    for (const u of r.usage) if (isToday(u.at) && wokenAt.has(u.at)) spent += u.costUsd;
  }
  return spent;
}

// ---------- the Shuttle's Loom tools (ADR 0031) ----------

const show = (v: unknown) => (Array.isArray(v) ? v.join(",") : v) || "none";

/** The task and project memory tools, the same for the Shuttle and an outside agent; `by` signs the change. */
function writeTask(a: Record<string, any>, by: string): string {
  const slug = store.checkSlug(a.project);
  const { project: _, id, check = [], ...fields } = a;
  if (!id) return `${store.createTask(slug, fields, by).id} created`;
  const before = store.readTask(slug, store.checkTaskId(id)) ?? bad("no such task", 404);
  if (!Array.isArray(check) || check.some((c) => !Number.isInteger(c?.index) || typeof c?.checked !== "boolean"))
    bad("check is a list of {index, checked}");
  const after: Record<string, any> = Object.keys(fields).length ? store.patchTask(slug, id, fields, by) : before;
  for (const c of check) store.toggleChecklist(slug, id, c.index, c.checked);
  const changes = Object.keys(fields).map((k) =>
    k === "body" || k === "comment" ? `${k} written` : `${k} ${show((before as Record<string, any>)[k])} -> ${show(after[k])}`);
  for (const c of check) changes.push(`item ${c.index} ${c.checked ? "ticked" : "unticked"}`);
  return `${id}: ${changes.join("; ") || "nothing changed"}`;
}
function writeMemory(a: Record<string, any>): string {
  const slug = store.checkSlug(a.project);
  const file = `${a.name}.md`;
  const exists = store.listMemory(slug).some((e) => e.file === file);
  const saved = store.saveMemory(slug, exists ? file : undefined, a);
  return `memory ${saved.file} ${exists ? "replaced" : "added"}${saved.over ? `; ${saved.over}` : ""}`;
}

/** One call of a tool Loom gives an outside coding agent: it reads and writes files, and starts nothing (ADR 0064). */
async function agentTool(name: string, a: Record<string, any>): Promise<string> {
  if (name === "context") {
    const slug = a.project ? store.checkSlug(a.project) : projectAt(String(a.cwd ?? ""));
    if (!slug || !existsSync(store.projectDir(slug))) bad(`no such project; Loom has ${store.listProjectSlugs().join(", ") || "none yet"}`, 404);
    return projectContext(slug!);
  }
  if (name === "task") return writeTask(a, "agent");
  if (name === "memory") return writeMemory(a);
  if (name === "artifact") {
    const [title, text] = [needText(a.title, "title"), needText(a.content, "content")];
    const content = store.formatFrontmatter({ title, origin: "generated", task: a.task, created: store.today() }, text);
    const saved = store.createArtifact(store.checkSlug(a.project), { title, content, task: a.task });
    return `saved ${store.artifactPath(a.project, saved.name)}${saved.over ? `; ${saved.over}` : ""}`;
  }
  return bad(`no tool ${name}`);
}

/** One call of a Shuttle tool. A write answers with only the id and what changed, never a task body. */
async function shuttleTool(name: string, a: Record<string, any>): Promise<string> {
  const slug = () => store.checkSlug(a.project);
  const runLine = (r: RunMeta) => `run ${r.id} ${r.kind} ${r.status} "${r.title}"${r.error ? ` error: ${firstLine(r.error, 200)}` : ""}`;
  if (name === "task") return writeTask(a, "shuttle");
  if (name === "memory") {
    if (a.project) return writeMemory(a);
    const text = needText(a.body);
    if (text.split("\n").length > 40) bad("the notebook is at most 40 lines");
    store.writeAtomic(join(DATA, "SHUTTLE.md"), text + "\n");
    return "notebook replaced";
  }
  if (name === "thread") {
    if (a.action === "stop") {
      if (!stopRun(String(a.run))) bad("the run is not in progress", 409);
      return `run ${a.run} stopping`;
    }
    const id = store.checkTaskId(a.task);
    if (a.action === "note") return `note on ${id}, delivered to ${note(slug(), id, a, false).delivered} running Thread(s)`;
    if (a.action === "approve") {
      if (getRun(store.loadState().shuttle ?? "")?.status !== "running" || woken) bad("the Shuttle records an approval only while answering the owner", 403);
      const after = store.readTask(slug(), id)?.after ?? bad("an approval is for a task that waits on another (after)");
      store.appendEvent(slug(), id, { by: "shuttle", type: "run", detail: `approved to start after ${after.join(", ")}` });
      return `${id} approved to start after ${after.join(", ")}`;
    }
    if (a.action !== "start") bad("action must be start, approve, note or stop");
    const run = delegate(slug(), id, { instructions: a.text }, "shuttle");
    return `${threadsOf(slug(), id).find((t) => t.run.id === run.id)?.address ?? id} started, run ${run.id}`;
  }
  if (name === "automation") {
    // On the owner's word only, and only a Claude prompt: a command automation runs a shell, which the
    // Shuttle has not; the charter's retro stays the owner's, set in Settings (ADR 0050, 0061).
    if (getRun(store.loadState().shuttle ?? "")?.status !== "running" || woken) bad("the Shuttle saves an automation only while answering the owner", 403);
    const { id, ...fields } = a;
    if (fields.kind !== undefined && fields.kind !== "claude") bad("the Shuttle saves only a Claude prompt automation, not a command", 403);
    const old = id ? store.listAutomations().find((x) => x.id === id) ?? bad("no such automation", 404) : undefined;
    if (old?.kind === "command" || (id && id === store.loadConfig().charter?.retro)) bad("that automation is the owner's to change", 403);
    const saved = saveAutomation(id, { ...old, ...fields, kind: "claude" }, "shuttle");
    return `automation ${saved.id} ${old ? "changed" : "added"}: "${saved.name}", ${saved.time && saved.enabled ? `daily at ${saved.time}` : "on demand"}`;
  }
  if (name === "ingest") return `ingest started, run ${(await ingest(a.text, a.project)).id}`;
  if (name === "look") {
    if (a.run) {
      const r = getRun(String(a.run)) ?? bad("no such run", 404);
      return [runLine(r), ...(r.result ? [cut(r.result, 1500)] : [])].join("\n");
    }
    const t = store.readTask(slug(), store.checkTaskId(a.task)) ?? bad("no such task", 404);
    const runs = threadsOf(slug(), t.id).map((th) => `${th.address} ${runLine(th.run)}`);
    return [`${t.id} ${t.status} ${t.priority}${t.due ? ` due ${t.due}` : ""} "${t.title}"`, ...runs].join("\n");
  }
  return bad(`no tool ${name}`);
}

/**
 * Loom's MCP endpoints, the Shuttle's and an outside agent's, each with its own tools: JSON-RPC, one POST per message and a plain
 * JSON answer, so it keeps no session and no stream (MCP's streamable HTTP transport allows both).
 */
async function mcp(req: Request, tools: readonly object[], call: (name: string, a: Record<string, any>) => Promise<string>): Promise<Response> {
  if (req.method !== "POST") return new Response(null, { status: 405 });
  const { id, method, params } = await readBody(req);
  // A notification gets no answer.
  if (id === undefined) return new Response(null, { status: 202 });
  const reply = (result: unknown) => json({ jsonrpc: "2.0", id, result });
  if (method === "initialize")
    return reply({ protocolVersion: params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "loom", version: "1" } });
  if (method === "ping") return reply({});
  if (method === "tools/list") return reply({ tools });
  if (method !== "tools/call") return json({ jsonrpc: "2.0", id, error: { code: -32601, message: `no method ${method}` } });
  try {
    return reply({ content: [{ type: "text", text: await call(params?.name, params?.arguments ?? {}) }] });
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    return reply({ content: [{ type: "text", text: e.message }], isError: true });
  }
}

// ---------- seeing merges ----------

const PR_URL = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g;
const prsCheckedAt = new Map<string, number>();
const STACKED = "merged into a branch other than main";
const CONFLICTS = "conflicts with main";

/**
 * Runs gh and answers with its trimmed output, or undefined when it fails three times: GitHub's API
 * fails now and then (a timeout, a 5xx), and one such failure must not read as a red check. Each
 * failure's stderr goes to the server log, so the reason is kept.
 */
async function gh(...args: string[]): Promise<string | undefined> {
  for (let attempt = 1; ; attempt++) {
    const proc = Bun.spawn(["gh", ...args], { cwd: store.APP_ROOT, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, GH_NO_UPDATE_NOTIFIER: "1" } });
    const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
    if ((await proc.exited) === 0) return out.trim();
    console.error(`gh ${args.join(" ")} failed (attempt ${attempt}): ${err.trim()}`);
    if (attempt === 3) return undefined;
    await Bun.sleep(2_000);
  }
}

/**
 * Each task in review whose latest Thread report names PRs (or, with no report, whose body does), at most once a minute (on the minute timer,
 * and when the board loads): when all of them
 * are merged into main, by Loom or by the owner's hand, the merge is recorded, and the task is done unless an
 * exit criterion is open; one merged into a stacked branch, or closed unmerged, asks the owner once.
 * On the charter's project, open PRs that main left conflicting get a rebase Thread (ADR 0053).
 * A PR the timeline already records as merged is not seen again, so neither a restart nor a reopened
 * task records the same merge twice; a task asked about a stacked merge waits for its next report.
 */
async function seeMerges() {
  for (const slug of store.listProjectSlugs()) {
    for (const t of store.listTasks(slug)) {
      const key = `${slug}/${t.id}`;
      if (t.status !== "review" || Date.now() - (prsCheckedAt.get(key) ?? 0) < 60_000) continue;
      const log = store.readTimeline(slug, t.id);
      const report = log.findLast((e) => e.type === "comment" && /^T-\d+\.\d+$/.test(e.by));
      const recorded = mergedPRs(log);
      // A task that never had a Thread (one filed from an issue, say) has only its body to name its PRs.
      const prs = [...new Set((report?.body ?? t.body).match(PR_URL) ?? [])].filter((pr) => !recorded.includes(pr));
      if (!prs.length) continue;
      // A merged PR never changes its base, so after the stacked-merge question gh has nothing new to say.
      const asked = log.filter((e) => e.by === "loom" && e.type === "question" && e.time > (report?.time ?? ""));
      if (asked.some((e) => e.body.includes(STACKED))) continue;
      prsCheckedAt.set(key, Date.now());
      // A PR merged into a stacked branch is not on main yet, so it counts as not merged.
      const states = await Promise.all(prs.map((pr) => gh("pr", "view", pr, "--json", "state,baseRefName,mergeable,commits", "-q", '.state + " " + .baseRefName + " " + .mergeable + " " + .commits[-1].committedDate')));
      const closed = prs.filter((_, i) => states[i]?.startsWith("CLOSED "));
      const stacked = prs.filter((_, i) => states[i]?.startsWith("MERGED ") && !states[i]!.startsWith("MERGED main "));
      const conflicting = prs.filter((_, i) => states[i]?.startsWith("OPEN main CONFLICTING "));
      if (stacked.length)
        store.appendEvent(slug, t.id, { by: "loom", type: "question", body: `${stacked.join(", ")} ${STACKED}, so Loom will not see its work reach main. Say how this task should end.` });
      else if (states.every((s) => s?.startsWith("MERGED main "))) recordMerge(slug, t.id, `Merged: ${prs.join(", ")}.`);
      else if (closed.length && !asked.length)
        store.appendEvent(slug, t.id, { by: "loom", type: "question", body: `${closed.join(", ")} was closed without merging. Reopen it, or say how this task should end.` });
      else if (conflicting.length && !asked.some((e) => e.body.includes(CONFLICTS)) && slug === store.loadConfig().charter?.project) {
        // A merge to main left charter PRs conflicting: Loom starts one Thread to rebase them all. A PR whose
        // last commit is older than its last rebase's start was not pushed by it, so rebasing again would
        // loop (its review's report follows the rebase's): Loom asks the owner about that one instead.
        const rebases = threadsOf(slug, t.id, log).filter((th) => th.run?.purpose?.startsWith("rebase "));
        const n = (pr: string) => pr.split("/").pop();
        const stuck = conflicting.filter((pr) => {
          const last = rebases.findLast((th) => new RegExp(`PR #${n(pr)}\\b`).test(th.run!.purpose!));
          return last && Date.parse(states[prs.indexOf(pr)]!.split(" ")[3]!) <= Date.parse(last.time);
        });
        const rebase = conflicting.filter((pr) => !stuck.includes(pr));
        const why = new Map(stuck.map((pr) => [pr, "its last rebase left it conflicting"]));
        try {
          if (rebase.length) delegate(slug, t.id, { instructions: `rebase ${rebase.map((pr) => `PR #${n(pr)}`).join(" and ")}` }, "loom");
        } catch (e) {
          for (const pr of rebase) why.set(pr, (e as Error).message);
        }
        for (const [pr, reason] of why)
          store.appendEvent(slug, t.id, { by: "loom", type: "question", body: `${pr} ${CONFLICTS}, and Loom did not start its rebase: ${reason}. Rebase it, or say what to do.` });
      }
    }
  }
}

// ---------- the merge rule and running merged code ----------

/**
 * When a review Thread on Loom ends, the server merges its PR under the merge rule, or asks the owner
 * why not. A `changes` verdict is left to the Shuttle, which starts a fix-up Thread.
 */
async function mergeOnApprove(m: RunMeta, held?: string) {
  const n = /^review PR #(\d+)\b/i.exec(m.purpose ?? "")?.[1];
  if (m.kind !== "task" || m.project !== LOOM_PROJECT || !m.taskId || !n) return;
  const [slug, id, reviewer] = [m.project, m.taskId, author(m)];
  const log = store.readTimeline(slug, id);
  if (log.findLast((e) => e.type === "review" && e.by === reviewer)?.detail === "changes") return;
  const url = log.flatMap((e) => (e.type === "comment" && e.body.match(PR_URL)) || []).find((u) => u.endsWith(`/pull/${n}`));
  // The head as the review ends, read before the merge rule waits up to 30 minutes for CI, so a
  // commit pushed during that wait makes the merge fail instead of merging unreviewed. A failed read is
  // tried again every 10 s for 75 s, so a GitHub outage of under a minute does not refuse (ADR 0055).
  let reviewed = held;
  for (const end = Date.now() + 75_000; url && !reviewed && Date.now() < end; ) {
    reviewed = await gh("pr", "view", url, "--json", "headRefOid", "-q", ".headRefOid");
    if (!reviewed) await Bun.sleep(10_000);
  }
  // A check that errors (gh missing, output not JSON) refuses, so the owner hears of it.
  const refused = (await mergeRefusal(log, reviewer, m.createdAt, url, gh).catch((e) => `one of its checks errored (${(e as Error).message})`))
    ?? (!reviewed ? "gh could not read its head" : undefined);
  // Checked last, as CI may have waited out another merge: code older than main merges nothing, and the
  // server runs this merge again at the same head once it has restarted on main (ADR 0052).
  if (!refused && (await behindMain())) {
    store.saveState({ heldMerges: { ...store.loadState().heldMerges, [m.id]: reviewed! } });
    if (!held) store.patchTask(slug, id, { status: "review", comment: `Loom holds the merge of ${url}: main has moved since Loom started, so it merges once Loom restarts on it.` }, "loom");
    return;
  }
  const why = refused ?? ((await gh("pr", "merge", url!, "--squash", "--delete-branch", "--match-head-commit", reviewed!)) === undefined
    ? "gh pr merge failed, or its head moved since the review" : undefined);
  if (why) {
    store.patchTask(slug, id, { status: "review" }, "loom");
    // The question names the head the owner is shown; their "merge #n" merges only that head.
    const head = url && (await gh("pr", "view", url, "--json", "headRefOid", "-q", ".headRefOid"));
    const ask = head ? `Say "merge #${n}" and Loom merges it at ${head}` : "Merge it yourself";
    store.appendEvent(slug, id, { by: "loom", type: "question", body: `Loom did not merge ${url ?? `PR #${n}`}: ${why}. ${ask}, or say what to change.` });
    return;
  }
  recordMerge(slug, id, `Merged ${url} on ${reviewer}'s approve.`);
}

/** The PRs a timeline already records as merged. */
function mergedPRs(log: ReturnType<typeof store.readTimeline>): string[] {
  return log.filter((e) => e.by === "loom" && e.type === "comment" && e.body.startsWith("Merged")).flatMap((e) => e.body.match(PR_URL) ?? []);
}

/**
 * A merge on its task: done only when every exit criterion is ticked (ADR 0047). Recorded once: the
 * minute check and a merge call can both see one merge, each having read the timeline before awaiting gh.
 */
function recordMerge(slug: string, id: string, comment: string) {
  const recorded = mergedPRs(store.readTimeline(slug, id));
  if ((comment.match(PR_URL) ?? []).every((pr) => recorded.includes(pr))) return;
  const exit = store.countChecklist(store.extractSection(store.readTask(slug, id)?.body ?? "", "Exit criteria"));
  const open = exit.total - exit.checked;
  store.patchTask(slug, id, { status: open ? "review" : "done", comment: `${comment}${open ? ` ${open} exit criteria still open, so it stays in review.` : ""}` }, "loom");
  if (slug === LOOM_PROJECT) restartAfter = `${slug}/${id}`;
}

/**
 * What Loom did on the owner's "merge #n"s since the Shuttle's last turn, which drains it. One array
 * for the server's life, so a push that awaited a merge never lands in one a turn already replaced.
 */
const mergedOnWord: string[] = [];

/**
 * The owner's "merge #n" (ADR 0048), called only for a request with the owner's token: merges each
 * named PR Loom refused and asked about and has not seen merged, whatever the refusal was, since the
 * owner read it, and only at the head its latest refusal named, so commits pushed since merge nothing.
 * Answers one line per PR named.
 */
async function mergeOnOwnersWord(text: unknown): Promise<string[]> {
  const said: string[] = [];
  for (const n of ownersMergeWord(typeof text === "string" ? text : "")) {
    const asked = store.listTasks(LOOM_PROJECT).flatMap((t) => {
      const log = store.readTimeline(LOOM_PROJECT, t.id);
      const merged = mergedPRs(log);
      return log.filter((e) => e.by === "loom" && e.type === "question")
        .map((e) => /^Loom did not merge (\S+\/pull\/(\d+)): .* merges it at ([0-9a-f]{40}),/.exec(e.body))
        .filter((m) => m?.[2] === n && !merged.includes(m[1]!))
        .map((m) => ({ id: t.id, url: m![1]!, head: m![3]! }));
    }).at(-1);
    if (!asked) said.push(`Loom did not merge #${n}: it has no open refusal of that PR.`);
    else if (await behindMain()) said.push(`Loom did not merge #${n} yet: main has moved since Loom started. Say "merge #${n}" again once Loom restarts on it.`);
    else if ((await gh("pr", "merge", asked.url, "--squash", "--delete-branch", "--match-head-commit", asked.head)) === undefined)
      said.push(`Loom could not merge ${asked.url}: gh pr merge failed, or its head moved from ${asked.head.slice(0, 7)} since Loom asked.`);
    else {
      recordMerge(LOOM_PROJECT, asked.id, `Merged ${asked.url} on the owner's word.`);
      said.push(`Loom merged ${asked.url} on the owner's word.`);
    }
  }
  return said;
}

/** The checkout this server runs from; a test points it at a scratch clone. */
const CHECKOUT = process.env.LOOM_CHECKOUT || store.APP_ROOT;
/** The task whose merge the server restarts for, told if it cannot; a main moved outside any task tells the project's root. */
let restartAfter: string | undefined;
/** The origin/main the server could not run, so the tick neither retries nor tells the owner again until main moves. */
let failedMain: string | undefined;
/** The task whose merge failed its restart: the charter's starts stop until the owner restarts Loom. */
let failedRestart: string | undefined;
/** A check of origin/main is under way. */
let restarting = false;
/** Merge rules still running, some waiting for CI: a restart now would drop an approved PR unmerged. */
let merging = 0;
/** Set by the LaunchAgent scripts/launchd.sh writes: only then does an exit start Loom again, on the new code. */
const SUPERVISED = !!process.env.LOOM_SUPERVISOR;

const git = (...args: string[]) => {
  const r = Bun.spawnSync(["git", ...args], { cwd: CHECKOUT, timeout: 60_000, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  return r.success ? r.stdout.toString().trim() : undefined;
};

/** The commit this server started on, the code that decides its merges; none for a checkout that is not a clone. */
const RUNNING = existsSync(join(CHECKOUT, ".git")) ? git("rev-parse", "HEAD") : undefined;

/** Main has a merge this server's code lacks, whether or not the checkout has fast-forwarded to it. */
async function behindMain() {
  if (!RUNNING) return false;
  await Bun.spawn(["git", "fetch", "-q", "origin"], { cwd: CHECKOUT, timeout: 60_000, stdin: "ignore", stdout: "ignore", stderr: "ignore" }).exited;
  return Number(git("rev-list", "--count", `${RUNNING}..origin/main`)) > 0;
}

/**
 * Starts the merged origin/main from a worktree on a spare port with scratch data, and answers why
 * it did not answer GET /api/state within 30 seconds, or undefined when it did.
 */
async function bootCheck(): Promise<string | undefined> {
  const dir = mkdtempSync(join(tmpdir(), "loom-boot-"));
  const data = mkdtempSync(join(tmpdir(), "loom-boot-data-"));
  try {
    if (git("worktree", "add", "--detach", dir, "origin/main") === undefined) return "could not be checked out";
    // The packages the checkout has installed: a merge that changes them is the owner's (bun.lock is protected).
    if (existsSync(join(CHECKOUT, "node_modules"))) symlinkSync(join(CHECKOUT, "node_modules"), join(dir, "node_modules"));
    const port = 20_000 + Math.floor(Math.random() * 20_000);
    const proc = Bun.spawn(["bun", join(dir, "server", "index.ts")], {
      cwd: dir, env: { ...process.env, PORT: String(port), DASH_DATA_DIR: data }, stdin: "ignore", stdout: "ignore", stderr: "pipe",
    });
    let up = false;
    for (let i = 0; i < 300 && !up && proc.exitCode === null; i++) {
      up = await fetch(`http://127.0.0.1:${port}/api/state`).then((r) => r.ok, () => false);
      if (!up) await Bun.sleep(100);
    }
    const crashed = proc.exitCode !== null;
    proc.kill();
    const lines = (await new Response(proc.stderr).text()).split("\n").filter((l) => l.trim());
    const err = firstLine(lines.find((l) => /error/i.test(l)) ?? lines.at(-1) ?? "", 200);
    await proc.exited;
    return up ? undefined : `${crashed ? "exited before it answered" : "did not answer"} GET /api/state within 30 seconds${err ? ` (${err})` : ""}`;
  } finally {
    git("worktree", "remove", "--force", dir);
    rmSync(dir, { recursive: true, force: true });
    rmSync(data, { recursive: true, force: true });
  }
}

/**
 * Once no run is active and this checkout is behind origin/main, however main moved (Loom's merge, the
 * owner's on GitHub): when the new main boots, fast-forward and exit, for launchd to start the server
 * again on the new code. Otherwise, or with no launchd to start it, keep running and ask the owner once.
 */
async function restartOnMain() {
  // The tick and every run's end both call this; one check at a time, or a main that fails asks twice.
  if (restarting || hasLiveRuns() || merging || !existsSync(join(CHECKOUT, ".git"))) return;
  restarting = true;
  try {
    // Async with a limit: the tick fetches every minute, and a slow network must not stall the server.
    await Bun.spawn(["git", "fetch", "-q", "origin"], { cwd: CHECKOUT, timeout: 60_000, stdin: "ignore", stdout: "ignore", stderr: "ignore" }).exited;
    const main = git("rev-parse", "origin/main");
    if (!main || git("rev-list", "--count", "HEAD..origin/main") === "0") return void (restartAfter = undefined);
    // A main Loom already asked about is not retried, even for a merge that names a task: it asks once.
    if (main === failedMain) return void (restartAfter = undefined);
    const [slug, id] = (restartAfter ?? `${LOOM_PROJECT}/T-000`).split("/") as [string, string];
    restartAfter = undefined;
    const onMain = git("symbolic-ref", "--short", "HEAD") === "main";
    const failed = onMain ? await bootCheck() : `cannot be run: the checkout at ${CHECKOUT} is not on main`;
    // A run that started during the check would die with this server: try again once it ends.
    if (!failed && (hasLiveRuns() || merging)) return void (restartAfter = `${slug}/${id}`);
    // Unsupervised, an exit would stop Loom for good: keep the old code running and ask instead.
    const why = failed ?? (git("merge", "--ff-only", "origin/main") === undefined ? `booted, but the checkout at ${CHECKOUT} cannot fast-forward to it`
      : SUPERVISED ? undefined : "is checked out, but no launchd service starts Loom again after it exits (scripts/launchd.sh install adds one)");
    if (why) {
      failedMain = main;
      // A checkout on a branch is a development server: it says so, but the charter's starts go on.
      if (onMain) failedRestart = `${slug}/${id}`;
      store.appendEvent(slug, id, { by: "loom", type: "question", body: `Loom kept running the old code: the merged main ${why}. Fix main, or restart Loom by hand.` });
      return;
    }
    const sha = git("rev-parse", "--short", "HEAD");
    // Loom asked about an earlier main that did not boot, on the task it named or the root; this one boots, so Loom settles it.
    for (const key of [`${LOOM_PROJECT}/T-000`, ...(failedRestart ? [failedRestart] : [])]) {
      const [s, i] = key.split("/") as [string, string];
      const log = store.readTimeline(s, i);
      const at = log.findLastIndex((e) => e.type === "question");
      // Open while nothing of Loom's follows it, as in blockOf; checked here because a merged task is done.
      if (log[at]?.by === "loom" && !log.slice(at).some((e) => e.by === "loom" && e.type === "comment"))
        store.appendEvent(s, i, { by: "loom", type: "comment", body: `Loom restarted on ${sha}, so the question above is settled.` });
    }
    console.log(`Restarting on ${sha}, merged for ${slug}/${id}`);
    store.saveState({ restartedFor: `${slug}/${id}`, reviewsDue: [...unreviewed] });
    process.exit(0);
  } finally {
    restarting = false;
  }
}

// ---------- daily schedule ----------

const hhmm = (d = new Date()) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

/** Records that an automation's daily run is settled for today, so the tick leaves it until tomorrow. */
const markRan = (id: string) => store.saveState({ automationRan: { ...store.loadState().automationRan, [id]: store.today() } });

/**
 * Checked every minute, so a machine that slept through an automation's time still runs it, once per day,
 * and a merge or a conflict on main is seen with no board open.
 */
function scheduleTick() {
  void pushIfDue().catch((e) => console.error("backup push:", (e as Error).message));
  void restartOnMain().catch((e) => console.error("restart:", (e as Error).message));
  void seeMerges().catch((e) => console.error("seeing merges:", (e as Error).message));
  void retryRefusedReviews().catch((e) => console.error("refused reviews:", (e as Error).message));
  try {
    for (const a of store.listAutomations()) {
      if (!a.enabled || !a.time || hhmm() < a.time || store.loadState().automationRan?.[a.id] === store.today()) continue;
      // Recorded before dispatch: a crash here skips the day rather than repeating it.
      markRan(a.id);
      void runAutomation(a).catch((e) => console.error(`automation ${a.name}:`, (e as Error).message));
    }
  } catch (e) {
    console.error("schedule:", (e as Error).message);
  }
}

/** An automation saved after its time of day waits for tomorrow instead of firing at the next tick. */
function saveAutomation(id: string | undefined, input: Record<string, unknown>, by: string): Automation {
  const a = store.saveAutomation(id, input, by);
  if (a.time && a.time <= hhmm()) markRan(a.id);
  return a;
}

// ---------- reads ----------

const summary = ({ body: _body, ...t }: Task): TaskSummary => t;

function snapshot(): Snapshot {
  const cliEffort: Record<string, string> = {};
  let cliModel = "";
  try {
    const s = JSON.parse(store.readText(join(homedir(), ".claude", "settings.json")) ?? "{}");
    cliModel = s.model ?? "";
    if (s.effortLevel) cliEffort[""] = s.effortLevel;
    for (const [model, m] of Object.entries<{ effortLevel?: string }>(s.modelSettings ?? {})) if (m.effortLevel) cliEffort[model] = m.effortLevel;
  } catch {}
  return {
    dataDir: DATA,
    commit: RUNNING,
    cliModel,
    cliEffort,
    config: store.loadConfig(),
    charterSpent: charterSpentToday(),
    automations: store.listAutomations(),
    lastBackupPush: store.loadState().lastBackupPush,
    shuttle: getRun(store.loadState().shuttle ?? ""),
    // The root task T-000 is the project itself, so it is the project here, not one of its tasks.
    projects: store.listProjectSlugs().map((slug) => ({
      ...store.readProject(slug),
      tasks: store.listTasks(slug).filter((t) => t.id !== "T-000").map(summary),
      artifacts: store.listArtifacts(slug).length,
      memory: store.listMemory(slug).length,
    })),
    runs: listRuns(150),
    board: board(),
  };
}

function taskDetail(slug: string, id: string): TaskDetail {
  const tasks = store.listTasks(slug);
  const task = tasks.find((t) => t.id === id) ?? bad("no such task", 404);
  const artifacts = store.listArtifacts(slug);
  return {
    task,
    timeline: store.readTimeline(slug, id),
    ancestors: store.ancestorsOf(tasks, id).reverse().map((a) => ({
      id: a.id, title: a.title, status: a.status,
      context: store.extractSection(a.body, "Context"),
      artifacts: artifacts.filter((x) => x.task === a.id),
    })),
    // A task with no parent is part of its project's root task, T-000.
    children: tasks.filter((t) => t.parent === id || (id === "T-000" && !t.parent && t.id !== id)).map(summary),
    artifacts: artifacts.filter((a) => a.task === id),
    runs: listRuns().filter((r) => r.project === slug && r.taskId === id),
    linkedFrom: store.projectGraph(slug).edges
      .filter((e) => e.rel === "mentions" && (e.to === id || e.to.startsWith(`${id}#`) || e.to.startsWith(`${id}.`)))
      .map((e) => ({ from: e.from, line: e.line ?? "" })),
  };
}

// ---------- http ----------

const json = (data: unknown, status = 200) => Response.json(data, { status });

// Marks the dashboard page's notes and Starts as the owner's. Held in memory only, and handed to a
// browser page, never to curl: it stops an agent being mislabelled, not a deliberate forgery.
const OWNER_TOKEN = crypto.randomUUID();
const isOwner = (req: Request) => req.headers.get("x-loom-owner") === OWNER_TOKEN;
const LOCAL_HOSTS = [`127.0.0.1:${PORT}`, `localhost:${PORT}`, `[::1]:${PORT}`];

/** Loopback Host, a local Origin when one is sent, and JSON for anything that mutates. */
function gate(req: Request): Response | undefined {
  if (!LOCAL_HOSTS.includes((req.headers.get("host") ?? "").toLowerCase())) return json({ error: "forbidden host" }, 403);
  const origin = req.headers.get("origin");
  // A sandboxed artifact has the opaque origin "null" and lands here.
  if (origin !== null && !LOCAL_HOSTS.some((h) => origin.toLowerCase() === `http://${h}`)) return json({ error: "forbidden origin" }, 403);
  if (req.method !== "GET" && req.method !== "HEAD") {
    const type = (req.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (type !== "application/json") return json({ error: "mutations must be application/json" }, 415);
  }
  return undefined;
}

async function readBody(req: Request): Promise<Record<string, any>> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return bad("the body must be JSON");
  }
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, any>) : bad("the body must be a JSON object");
}

async function api(req: Request, url: URL): Promise<Response> {
  let seg: string[];
  try {
    seg = url.pathname.split("/").filter(Boolean).slice(1).map(decodeURIComponent);
  } catch {
    return bad("malformed path");
  }
  const m = req.method;
  // A page left open across a restart sends the last start's token: refused, so the page fetches the
  // new one and resends, rather than the owner's "merge #n" passing silently as an agent's message.
  if (req.headers.get("x-loom-owner") && !isOwner(req)) bad("the owner's token is from an earlier start of Loom", 403);
  const is = (method: string, ...pattern: (string | null)[]) =>
    m === method && seg.length === pattern.length && pattern.every((p, i) => p === null || p === seg[i]);
  // An agent's curl allow rule can be bent to reach any route, so the server keeps these for the owner (ADR 0026).
  if ((m === "DELETE" || is("PUT", "config") || is("POST", "automations") || is("PUT", "automations", null)) && !isOwner(req))
    bad("only the owner can do that", 403);
  // The Shuttle is the only other caller of the task routes; Threads write their files (ADR 0026).
  const by = isOwner(req) ? "me" : "shuttle";

  if (is("GET", "state")) {
    void seeMerges().catch((e) => console.error("seeing merges:", (e as Error).message));
    return json(snapshot());
  }
  if (is("GET", "events"))
    return sse(req, (send) => {
      listeners.add(send);
      send("data: hello\n\n");
      return () => listeners.delete(send);
    });

  if (is("GET", "usage")) return json(usageRows(listRuns()));
  if (is("GET", "telemetry")) return json(readTelemetry());
  // The dashboard's views and clicks, batched. The server's clock decides the day.
  if (is("POST", "telemetry")) {
    const events: Record<string, any>[] = (await readBody(req)).events;
    if (!Array.isArray(events)) bad("events must be a list");
    track(...events.filter((e) => e && (e.ev === "view" || e.ev === "click")).map(({ t: _, ...e }) => ({ ...e, src: "web" })));
    return json({ ok: true });
  }
  if (is("GET", "owner"))
    return req.headers.get("sec-fetch-site") === "same-origin" ? json({ token: OWNER_TOKEN }) : bad("the owner's token goes only to the dashboard page", 403);

  if (is("GET", "config")) return json(store.loadConfig());
  if (is("PUT", "config")) return json(store.saveConfig(await readBody(req)));

  if (is("POST", "ingest")) {
    const b = await readBody(req);
    return json(await ingest(b.text, b.project));
  }

  if (seg.length === 1 && seg[0] === "mcp") return mcp(req, SHUTTLE_TOOLS, shuttleTool);
  if (seg.length === 2 && seg[0] === "mcp" && seg[1] === "agent") return mcp(req, AGENT_TOOLS, agentTool);
  // The plugin's SessionStart hook posts its input here and prints the answer; outside every project that is nothing.
  if (is("POST", "context")) {
    const slug = projectAt(String((await readBody(req)).cwd ?? ""));
    return new Response(slug ? projectContext(slug) : "");
  }
  if (is("POST", "shuttle")) {
    const b = await readBody(req);
    // Only listed values pass, since they become CLI arguments.
    const override = { model: MODELS.find((m) => m.value === b.model)?.value, effort: EFFORTS.find((e) => e === b.effort) };
    // A busy Shuttle refuses the message before Loom merges on it; lines add up until a turn hears them.
    const last = getRun(store.loadState().shuttle ?? "");
    const busy = last && (last.status === "queued" || last.status === "running");
    // An order without the owner's token merges nothing, and the Shuttle hears why, so it can tell the owner.
    if (!busy) mergedOnWord.push(...(isOwner(req) ? await mergeOnOwnersWord(b.text)
      : ownersMergeWord(String(b.text ?? "")).map((n) => `Loom did not merge #${n}: the message did not carry the owner's token from the dashboard page.`)));
    return json(talkToShuttle(b.text, b.fresh, override));
  }

  if (is("POST", "automations")) return json(saveAutomation(undefined, await readBody(req), "me"));
  if (is("PUT", "automations", null)) return json(saveAutomation(seg[1], await readBody(req), "me"));
  if (is("DELETE", "automations", null)) return store.deleteAutomation(seg[1]!), json({ ok: true });
  if (is("POST", "automations", null, "run"))
    return json(await runAutomation(store.listAutomations().find((a) => a.id === seg[1]) ?? bad("no such automation", 404)));

  if (seg[0] === "runs" && seg[1]) {
    const run = getRun(seg[1]) ?? bad("no such run", 404);
    if (is("GET", "runs", null)) return json(run);
    if (is("GET", "runs", null, "stream"))
      return sse(req, (send, close) =>
        subscribe(run.id, (line) => {
          if (line) return send(`data: ${JSON.stringify(line)}\n\n`);
          send("event: end\ndata: {}\n\n");
          close();
        }),
      );
    if (is("POST", "runs", null, "stop")) {
      if (!stopRun(run.id)) bad("the run is not in progress", 409);
      return json({ ok: true });
    }
    if (is("POST", "runs", null, "message")) {
      const b = await readBody(req);
      const text = needText(b.text);
      const override = { model: MODELS.find((m) => m.value === b.model)?.value, effort: EFFORTS.find((e) => e === b.effort) };
      try {
        return json(sendMessage(run.id, text, override));
      } catch (e) {
        return bad((e as Error).message, 409);
      }
    }
  }

  if (is("POST", "projects")) return json(store.createProject(needText((await readBody(req)).name, "name")));

  if (seg[0] === "projects" && seg[1]) {
    const slug = store.checkSlug(seg[1]);
    if (!existsSync(store.projectDir(slug))) bad("no such project", 404);
    const P = (method: string, ...pattern: (string | null)[]) => is(method, "projects", null, ...pattern);

    if (P("PATCH")) return json(store.patchProject(slug, await readBody(req)));
    if (P("DELETE")) return store.deleteProject(slug), json({ ok: true });
    if (P("GET", "instructions")) return json({ text: store.readInstructions(slug) });
    if (P("PUT", "instructions")) {
      if (!isOwner(req)) bad("only the owner can do that", 403);
      return json({ text: store.writeInstructions(slug, (await readBody(req)).text) });
    }
    if (P("GET", "graph")) return json(store.projectGraph(slug));

    if (P("POST", "sources")) {
      const b = await readBody(req);
      return json(store.addSource(slug, b.url, b.title));
    }
    if (P("DELETE", "sources", null)) return json(store.removeSource(slug, seg[3]!));
    if (P("POST", "repos")) {
      const b = await readBody(req);
      return json(store.addRepo(slug, b.path, b.name));
    }
    if (P("DELETE", "repos", null)) return json(store.removeRepo(slug, seg[3]!));

    if (P("POST", "tasks")) return json(store.createTask(slug, await readBody(req), by));
    if (seg[2] === "tasks" && seg[3]) {
      const id = store.checkTaskId(seg[3]);
      if (P("GET", "tasks", null)) return json(taskDetail(slug, id));
      if (P("PATCH", "tasks", null)) return json(store.patchTask(slug, id, await readBody(req), by));
      if (P("DELETE", "tasks", null)) return store.deleteTask(slug, id), json({ ok: true });
      if (P("POST", "tasks", null, "comments")) {
        const b = await readBody(req);
        if (!store.readTask(slug, id)) bad("no such task", 404);
        const text = typeof b.text === "string" ? b.text.trim() : "";
        if (!text && !b.done) bad("text must not be empty");
        if (text) store.appendEvent(slug, id, { by, type: "comment", body: text });
        if (b.done) store.patchTask(slug, id, { status: "done" }, by);
        return json({ ok: true });
      }
      if (P("POST", "tasks", null, "checklist")) {
        const b = await readBody(req);
        if (!Number.isInteger(b.index) || typeof b.checked !== "boolean") bad("index and checked are required");
        return json(store.toggleChecklist(slug, id, b.index, b.checked));
      }
      if (P("POST", "tasks", null, "note")) {
        const b = await readBody(req);
        // The owner's "merge #n" on the board does what it does in the conversation. A merge is on its
        // task's timeline; a failed one becomes a question under the note, so the board shows it.
        const said = isOwner(req) ? await mergeOnOwnersWord(b.text) : [];
        const noted = note(slug, id, b, isOwner(req));
        for (const line of said.filter((l) => !l.startsWith("Loom merged"))) store.appendEvent(slug, id, { by: "loom", type: "question", body: line });
        return json(noted);
      }
      if (P("POST", "tasks", null, "unblock")) return json(unblock(slug, id, (await readBody(req)).text, isOwner(req)));
      if (P("POST", "tasks", null, "delegate")) return json(delegate(slug, id, await readBody(req), by));
    }

    if (P("GET", "artifacts")) return json(store.listArtifacts(slug));
    if (P("POST", "artifacts")) return json(store.createArtifact(slug, await readBody(req)));
    if (P("GET", "artifacts", null)) return json(store.readArtifact(slug, seg[3]!));
    if (P("PUT", "artifacts", null)) return json(store.writeArtifact(slug, seg[3]!, (await readBody(req)).content));
    if (P("PATCH", "artifacts", null)) return json(store.pinArtifact(slug, seg[3]!, (await readBody(req)).pinned));
    if (P("DELETE", "artifacts", null)) return store.deleteArtifact(slug, seg[3]!), json({ ok: true });
    if (P("GET", "artifacts", null, "raw")) {
      const a = store.readArtifact(slug, seg[3]!);
      // Untrusted HTML: an opaque origin wherever it is opened, and no content sniffing.
      // Shown inline in a document, the page tells the app its height so the frame can fit it.
      // It gets no vertical scrollbar, whose coming and going would change the height it reports.
      const report = url.searchParams.get("view") === "embed"
        ? '<script>document.documentElement.style.overflowY = "hidden"; new ResizeObserver(() => parent.postMessage({ loomHeight: document.documentElement.offsetHeight }, "*")).observe(document.documentElement)</script>'
        : "";
      return new Response(a.content + report, {
        headers: {
          "Content-Type": a.kind === "html" && url.searchParams.get("view") !== "source" ? "text/html; charset=utf-8" : "text/plain; charset=utf-8",
          "Content-Security-Policy": "sandbox allow-scripts",
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "no-store",
        },
      });
    }

    if (P("GET", "memory")) return json(store.listMemory(slug));
    if (P("POST", "memory")) return json(store.saveMemory(slug, undefined, await readBody(req)));
    if (P("PUT", "memory", null)) return json(store.saveMemory(slug, seg[3]!, await readBody(req)));
    if (P("DELETE", "memory", null)) return store.deleteMemory(slug, seg[3]!), json({ ok: true });
  }

  return json({ error: "not found" }, 404);
}

// ---------- startup ----------

store.initStorage();
initRuns(notify, {
  started: runStarted,
  finished: (m, lines) => {
    runFinished(m, lines);
    merging++;
    unreviewed.add(m.id);
    // The Shuttle is woken after the merge rule and a restart, so it hears a refusal, and a restart's own wake-up replaces this one.
    // A failed merge or restart still wakes it.
    const log = (e: unknown) => console.error(`after run ${m.id}:`, (e as Error).message);
    // The review starts before the wake-up, so a quiet end sees it live.
    void mergeOnApprove(m).finally(() => merging--).then(restartOnMain).catch(log).then(() => startReview(m)).finally(() => unreviewed.delete(m.id)).then(() => {
      if (m.kind === "task" || m.kind === "shuttle") wakeShuttle();
    }).catch(log);
  },
});
// After the run records, so a Thread that died with the last server shows as interrupted.
for (const slug of store.listProjectSlugs()) store.writeGraph(slug);
await initBackup(hasLiveRuns);
setTimeout(scheduleTick, 5_000);
setInterval(scheduleTick, 60_000);
startWatcher();

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: PORT,
  development: !PROD,
  routes: { "/": index },
  async fetch(req) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return new Response("Not found", { status: 404 });
    const refused = gate(req);
    if (refused) return refused;
    const start = performance.now();
    let res: Response;
    try {
      res = await api(req, url);
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(`${req.method} ${url.pathname}:`, e);
      res = e instanceof HttpError ? json({ error: e.message }, e.status)
        : json({ error: PROD ? "internal error" : String((e as Error)?.stack ?? e) }, 500);
    }
    if (req.method !== "GET" && url.pathname !== "/api/telemetry")
      track({
        src: "server", ev: "api", method: req.method, path: url.pathname, status: res.status,
        ms: Math.round(performance.now() - start), actor: isOwner(req) ? "owner" : "agent", len: Number(req.headers.get("content-length") ?? 0),
      });
    return res;
  },
});

console.log(`Loom is running at http://127.0.0.1:${PORT}  (data: ${DATA})`);

// Started again on merged code: the Shuttle hears it now, so a follow-on waiting for the merge starts on it.
// Cleared first, so a crash in the wake-up does not repeat it (ADR 0044). The reviews the restart cut
// off start before it, so the Shuttle sees them live (ADR 0060).
const { restartedFor: restarted, reviewsDue = [] } = store.loadState();
restartedFor = restarted;
if (restartedFor) {
  store.saveState({ restartedFor: undefined, reviewsDue: undefined });
  for (const m of reviewsDue.map(getRun)) if (m) await startReview(m);
  wakeShuttle();
}
// Merges an older server held for this code: decided now, at the heads their reviews ended on (ADR 0052).
const heldMerges = store.loadState().heldMerges ?? {};
store.saveState({ heldMerges: undefined });
for (const [runId, head] of Object.entries(heldMerges)) {
  const m = getRun(runId);
  if (!m) continue;
  merging++;
  void mergeOnApprove(m, head).finally(() => merging--).then(restartOnMain).catch((e) => console.error(`held merge ${runId}:`, (e as Error).message));
}
