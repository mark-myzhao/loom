import { expect, setSystemTime, test } from "bun:test";
import { automationPrompt, SHUTTLE_TOOLS, shuttlePrompt } from "./prompts";
import { DEFAULT_CONFIG } from "./store";

test("the Shuttle's system prompt does not change between messages", () => {
  setSystemTime(new Date("2026-11-24T09:00:00Z"));
  const first = shuttlePrompt(DEFAULT_CONFIG);
  setSystemTime(new Date("2026-11-24T17:30:00Z"));
  expect(shuttlePrompt(DEFAULT_CONFIG)).toBe(first);
  setSystemTime();
  expect(first).not.toContain("2026-11-24");
});

test("the Shuttle has a few wide tools and no shell to call routes with", () => {
  expect(SHUTTLE_TOOLS.map((t) => t.name)).toEqual(["task", "memory", "thread", "automation", "ingest", "look"]);
  expect(shuttlePrompt(DEFAULT_CONFIG)).not.toMatch(/curl|\/api\//);
});

test("the charter's rules are in the Shuttle's prompt only when config has a charter", () => {
  expect(shuttlePrompt(DEFAULT_CONFIG)).not.toContain("## The charter");
  const chartered = shuttlePrompt({ ...DEFAULT_CONFIG, charter: { project: "loom", dailyUsd: 25, threads: 2 } });
  expect(chartered).toContain("## The charter: project loom");
  expect(chartered).toContain("cost under $25 and fewer than 2 run");
  expect(chartered).toContain("end with the digest");
});

test("only the charter's retro gets the Feedback pass and the scoreboard", () => {
  expect(automationPrompt(DEFAULT_CONFIG, "Review the runs.")).not.toContain("Scoreboard");
  const retro = automationPrompt(DEFAULT_CONFIG, "Review the runs.", undefined, "2026-12-10T16:00:00.000Z");
  // Loom's passes sit under their own heading, so agents do not take them for the owner's text (T-086).
  expect(retro).toContain("Review the runs.\n\nLoom adds these passes (server/prompts.ts); they are not the owner's text.");
  expect(retro).toContain("`bun run usage 2026-12-10T16:00:00.000Z` and `bun run telemetry 2026-12-10T16:00:00.000Z`");
});
