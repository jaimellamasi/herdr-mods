import assert from "node:assert/strict";
import { appendFile, copyFile, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zstdCompressSync } from "node:zlib";
import { test } from "node:test";
import { brief, clock, dollars, leftLine, othersLabel, splitMinor, totalOf, usd, windowState } from "../mods/agent-cost/format.js";
import { claude } from "../mods/agent-cost/helper/src/adapters/claude.ts";
import { codex } from "../mods/agent-cost/helper/src/adapters/codex.ts";
import { bucketOf, costOf, costParts, priceOf, type PriceTable } from "../mods/agent-cost/helper/src/pricing.ts";
import { readNewLines } from "../mods/agent-cost/helper/src/reader.ts";
import { lock } from "../mods/agent-cost/helper/src/state.ts";
import { addTokens, emptyTokens, type Context, type UsageEvent } from "../mods/agent-cost/helper/src/types.ts";

const fixture = (name: string) => new URL(`./fixtures/${name}`, import.meta.url);
const lines = async (name: string) => (await readFile(fixture(name), "utf8")).split("\n").filter(Boolean);
const sum = (events: UsageEvent[]) => events.reduce((t, e) => addTokens(t, e.tokens), emptyTokens());
const tmp = () => mkdtemp(join(tmpdir(), "herdr-cost-"));

async function context(): Promise<Context> {
  const home = await tmp();
  return { home, cacheDir: join(home, "cache"), claudeDir: join(home, ".claude"), codexDir: join(home, ".codex"), settings: {} };
}

test("claude: counts a reply once even when its usage is repeated on several lines", async () => {
  const events = claude.parse(await lines("claude.jsonl"), {});
  assert.equal(events.length, 2);
  assert.deepEqual(sum(events), { input: 15, output: 150, cacheRead: 3000, cacheWrite5m: 200, cacheWrite1h: 300 });
  assert.equal(events[0].promptTokens, 10 + 1000 + 500);
  assert.equal(events[0].at, Date.parse("2026-11-19T10:00:00.000Z"));
});

test("claude: dedupe survives a reply split across two reads", async () => {
  const all = await lines("claude.jsonl");
  const memo = {};
  assert.equal([...claude.parse(all.slice(0, 2), memo), ...claude.parse(all.slice(2), memo)].length, 2);
});

test("codex: turns running totals into per-request deltas priced at the model of their turn", async () => {
  const events = codex.parse(await lines("codex.jsonl"), {});
  assert.deepEqual(events.map((e) => e.model), ["gpt-6.2-astra", "gpt-6.1-sol"]);
  assert.deepEqual(events[0].tokens, { input: 200, output: 50, cacheRead: 800, cacheWrite5m: 0, cacheWrite1h: 0 });
  assert.deepEqual(events[1].tokens, { input: 200, output: 30, cacheRead: 1700, cacheWrite5m: 100, cacheWrite1h: 0 });
  assert.equal(events[1].promptTokens, 2000);
  assert.equal(events[0].at, Date.parse("2026-11-19T11:00:00.000Z"));
});

test("codex: a counter that restarts is not counted as negative", () => {
  const memo = {};
  const row = (input: number) => JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { input_tokens: input, output_tokens: 0, total_tokens: input } } } });
  codex.parse([row(5000)], memo);
  assert.equal(codex.parse([row(300)], memo)[0].tokens.input, 300);
});

test("codex: plan and limits come from the newest rate_limits its logs reported", async () => {
  const memo = {};
  codex.parse(await lines("codex.jsonl"), memo);
  const sub = await codex.subscription(await context(), [{}, memo]);
  assert.equal(sub.plan, "Business Pro Lite");
  assert.deepEqual(sub.limits.map((l) => [l.label, l.usedPct, l.windowMs]), [["Weekly", 12, 7 * 86400000], ["Session", 40, 5 * 3600000]]);
  assert.equal(sub.limits[0].resetsAt, 1795631071000);
});

test("codex: lists the last week of rollouts", async () => {
  const ctx = await context();
  const d = new Date();
  const dir = join(ctx.codexDir, "sessions", String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0"));
  await mkdir(dir, { recursive: true });
  await copyFile(fixture("codex.jsonl"), join(dir, "rollout-x.jsonl"));
  assert.deepEqual(await codex.logFiles(Date.now(), ctx), [join(dir, "rollout-x.jsonl")]);
});

test("claude: limits come from the saved status line input, plan from the account", async () => {
  const ctx = await context();
  await writeFile(join(ctx.home, ".claude.json"), JSON.stringify({ oauthAccount: { organizationType: "claude_team", userRateLimitTier: "default_claude_max_5x" } }));
  assert.equal((await claude.subscription(ctx, [])).needsStatusLine, true);

  await mkdir(ctx.cacheDir, { recursive: true });
  await writeFile(join(ctx.cacheDir, "claude-statusline.json"), JSON.stringify({ rate_limits: { five_hour: { used_percentage: 33, resets_at: 1795100000 }, seven_day: { used_percentage: 12, resets_at: 1795600000 } } }));
  const sub = await claude.subscription(ctx, []);
  assert.equal(sub.plan, "Team · Max 5x");
  assert.deepEqual(sub.limits.map((l) => [l.label, l.usedPct, l.resetsAt]), [["Session", 33, 1795100000000], ["Weekly", 12, 1795600000000]]);
});

test("claude: a Max plan isn't named twice", async () => {
  const ctx = await context();
  await writeFile(join(ctx.home, ".claude.json"), JSON.stringify({ oauthAccount: { organizationType: "claude_max", userRateLimitTier: "default_claude_max_20x" } }));
  assert.equal((await claude.subscription(ctx, [])).plan, "Max 20x");
});

test("reader: leaves a half-written line for the next read, and restarts a truncated file", async () => {
  const path = join(await tmp(), "log.jsonl");
  await writeFile(path, '{"a":1}\n{"b":');
  const cursor = { ino: 0, offset: 0 };
  assert.deepEqual((await readNewLines(path, cursor)).lines, ['{"a":1}']);
  await appendFile(path, '2}\n');
  assert.deepEqual(await readNewLines(path, cursor), { lines: ['{"b":2}'], restarted: false });
  assert.deepEqual((await readNewLines(path, cursor)).lines, []);
  await writeFile(path, '{"c":3}\n');
  assert.deepEqual(await readNewLines(path, cursor), { lines: ['{"c":3}'], restarted: true });
});

test("reader: an archived (.zst) log continues where its plain log was read", async () => {
  const dir = await tmp();
  const plain = join(dir, "rollout.jsonl");
  await writeFile(plain, '{"a":1}\n');
  const cursor = { ino: 0, offset: 0 };
  assert.deepEqual((await readNewLines(plain, cursor)).lines, ['{"a":1}']);
  await writeFile(`${plain}.zst`, zstdCompressSync(Buffer.from('{"a":1}\n{"b":2}\n')));
  assert.deepEqual(await readNewLines(`${plain}.zst`, cursor), { lines: ['{"b":2}'], restarted: false });
  assert.deepEqual((await readNewLines(`${plain}.zst`, cursor)).lines, []);
});

test("reader: reading a log line by line gives the same tokens as one read", async () => {
  const path = join(await tmp(), "c.jsonl");
  await writeFile(path, "");
  const cursor = { ino: 0, offset: 0 };
  const memo = {};
  const events: UsageEvent[] = [];
  for (const l of await lines("claude.jsonl")) {
    await appendFile(path, l + "\n");
    events.push(...claude.parse((await readNewLines(path, cursor)).lines, memo));
  }
  assert.deepEqual(sum(events), sum(claude.parse(await lines("claude.jsonl"), {})));
});

const TABLE: PriceTable = {
  "claude-x": {
    input_cost_per_token: 1e-6,
    output_cost_per_token: 2e-6,
    cache_read_input_token_cost: 1e-7,
    cache_creation_input_token_cost: 1.25e-6,
    cache_creation_input_token_cost_above_1hr: 2e-6,
  },
  "gpt-x": {
    input_cost_per_token: 1e-6,
    output_cost_per_token: 4e-6,
    cache_read_input_token_cost: 1e-7,
    input_cost_per_token_above_272k_tokens: 2e-6,
    output_cost_per_token_above_272k_tokens: 6e-6,
    input_cost_per_token_priority: 2e-6,
    output_cost_per_token_priority: 8e-6,
  },
  "claude-f": { input_cost_per_token: 1e-6, output_cost_per_token: 2e-6, fast_multiplier: 6 },
};

test("pricing: charges each token kind at its own rate", () => {
  const t = { input: 1_000_000, output: 1_000_000, cacheRead: 1_000_000, cacheWrite5m: 1_000_000, cacheWrite1h: 1_000_000 };
  assert.ok(Math.abs(costOf(TABLE, "claude-x", t)! - (1 + 2 + 0.1 + 1.25 + 2)) < 1e-9);
});

test("pricing: long prompts go to the long-context bucket and its rates", () => {
  assert.equal(bucketOf(TABLE, "gpt-x", 100_000), "gpt-x");
  assert.equal(bucketOf(TABLE, "gpt-x", 300_000), "gpt-x|long");
  assert.equal(bucketOf(TABLE, "claude-x", 900_000), "claude-x");
  assert.ok(Math.abs(costOf(TABLE, "gpt-x|long", { ...emptyTokens(), input: 1_000_000, output: 1_000_000 })! - 8) < 1e-9);
});

test("pricing: unknown models are unpriced rather than guessed; dated ids fall back to the base id", () => {
  assert.equal(costOf(TABLE, "mystery-model", emptyTokens()), null);
  assert.ok(priceOf(TABLE, "claude-x-20260101"));
});

test("window: % left, where the pace leads, and a window whose reset has passed starts over", () => {
  const now = Date.parse("2026-11-19T12:00:00Z");
  const week = 7 * 86400000;
  const fast = windowState({ usedPct: 70, resetsAt: now + week / 2, windowMs: week }, now);
  assert.deepEqual([fast.left, Math.round(fast.runsOutMs! / 3600000), fast.leftAtReset], [30, 36, null]);
  const slow = windowState({ usedPct: 10, resetsAt: now + week / 2, windowMs: week }, now);
  assert.deepEqual([slow.runsOutMs, Math.round(slow.leftAtReset!)], [null, 80]);
  assert.equal(windowState({ usedPct: 10, resetsAt: now + week - 1000, windowMs: week }, now).leftAtReset, null);
  const reset = windowState({ usedPct: 90, resetsAt: now - 1000, windowMs: week }, now);
  assert.deepEqual([reset.reset, reset.left, reset.runsOutMs], [true, 100, null]);
});

test("clock: 12-hour time without seconds, with the weekday when it isn't today or tomorrow", () => {
  const at = (days: number, h: number, m: number) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(h, m, 0, 0); return d.getTime(); };
  assert.equal(clock(at(0, 14, 20)), "2:20 PM");
  assert.equal(clock(at(1, 0, 5)), "tomorrow 12:05 AM");
  assert.match(clock(at(3, 21, 0)), /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat) 9:00 PM$/);
});

test("usd: cents under $1,000, whole dollars with separators above", () => {
  assert.deepEqual([usd(754.674), usd(1234.5), usd(1234567), usd(0.004), usd(null)], ["$754.67", "$1,235", "$1,234,567", "<$0.01", "$ —"]);
});

test("dollars: whole dollars with separators, and <$1 for cents", () => {
  assert.deepEqual([dollars(547.2), dollars(1234.5), dollars(0.49), dollars(0.5), dollars(0), dollars(null)], ["$547", "$1,235", "<$1", "$1", "$0", "$ —"]);
});

test("totalOf: sums models' cost, with + when one has no known price", () => {
  assert.equal(totalOf([{ usd: 10 }, { usd: 2.5 }], usd), "$12.50");
  assert.equal(totalOf([{ usd: 10 }, { usd: null }], dollars), "$10+");
  assert.equal(totalOf([], dollars), "$0");
});

test("splitMinor: models of $1 or more get their own row, most expensive first; the rest share one", () => {
  const { major, minor } = splitMinor([{ model: "a", usd: 5 }, { model: "b", usd: 0.2 }, { model: "c", usd: 90 }, { model: "d", usd: null }, { model: "e", usd: 1 }]);
  assert.deepEqual(major.map((m) => m.model), ["c", "a", "e"]);
  assert.deepEqual(minor.map((m) => m.model), ["b", "d"]);
  assert.equal(othersLabel(minor), "2 others");
  assert.equal(othersLabel([{ model: "claude-haiku-5-5", usd: 0.25 }]), "haiku-5-5");
});

test("brief: one rounded unit, to fit beside a limit's bar", () => {
  const min = 60_000;
  assert.deepEqual([brief(0), brief(45 * min), brief(150 * min), brief(6.6 * 24 * 60 * min), brief(-5)], ["0m", "45m", "3h", "7d", "0m"]);
});

test("leftLine: % left, then when it resets or, at the current pace, runs out", () => {
  const min = 60_000;
  assert.equal(leftLine({ left: 78.4, reset: false, remainingMs: 9 * min, runsOutMs: null }), "78% left · resets 9m");
  assert.equal(leftLine({ left: 12, reset: false, remainingMs: 600 * min, runsOutMs: 120 * min }), "12% left · out in 2h");
  assert.equal(leftLine({ left: 100, reset: true, remainingMs: 300 * min, runsOutMs: null }), "100% left");
});

test("lock: a lock left by a process that's gone is taken over at once", async () => {
  const path = join(await tmp(), "state.lock");
  await writeFile(path, "999999");
  const started = Date.now();
  const release = await lock(path);
  assert.ok(Date.now() - started < 1000);
  assert.equal(await readFile(path, "utf8"), String(process.pid));
  await release();
});

test("pricing: Fast uses the model's own priority prices, or its multiplier; the premium and cache savings are reported", () => {
  const t = { ...emptyTokens(), input: 1_000_000, output: 1_000_000 };
  assert.equal(bucketOf(TABLE, "gpt-x", 100, "fast"), "gpt-x|fast");
  assert.equal(bucketOf(TABLE, "gpt-x", 300_000, "fast"), "gpt-x|long|fast");
  assert.ok(Math.abs(costOf(TABLE, "gpt-x|fast", t)! - 10) < 1e-9);
  assert.ok(Math.abs(costOf(TABLE, "claude-f|fast", t)! - 18) < 1e-9);
  const c = costParts(TABLE, "gpt-x|fast", { ...t, cacheRead: 1_000_000 })!;
  assert.ok(Math.abs(c.total - c.standard - 5) < 1e-9);
  assert.ok(Math.abs(c.saved - 1.9) < 1e-9);
});

test("speed: Claude reads it from usage, Codex from its thread settings", () => {
  const claudeRow = JSON.stringify({ type: "assistant", timestamp: "2026-11-19T10:00:00Z", message: { id: "m", model: "claude-x", usage: { input_tokens: 1, output_tokens: 1, speed: "fast" } } });
  assert.equal(claude.parse([claudeRow], {})[0].speed, "fast");
  const memo = {};
  const total = (n: number) => JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { input_tokens: n, output_tokens: 0, total_tokens: n } } } });
  const tier = (t: string) => JSON.stringify({ type: "event_msg", payload: { type: "thread_settings_applied", thread_settings: { model: "gpt-x", service_tier: t } } });
  const events = codex.parse([tier("priority"), total(10), tier("default"), total(20)], memo);
  assert.deepEqual(events.map((e) => [e.model, e.speed]), [["gpt-x", "fast"], ["gpt-x", "standard"]]);
});

test("dashboard summary: range, per-tool totals and sessions, type and speed splits, unpriced models", async () => {
  const { summarize, rangeStart } = await import("../mods/agent-cost/summary.js");
  const t = (n: number) => ({ input: n, output: n, cacheRead: n, cacheWrite5m: 0, cacheWrite1h: 0 });
  const cost = (total: number, standard = total) => ({ input: total / 2, output: total / 2, cacheRead: 0, cacheWrite: 0, total, saved: 1, standard });
  const report = {
    tools: [{ app: "a", label: "A", program: "a", color: "#111111" }, { app: "b", label: "B", program: "b", color: "#222222" }],
    history: {
      rows: [
        { day: "2026-11-20", app: "a", model: "m1", speed: "standard", tokens: t(10), cost: cost(4) },
        { day: "2026-11-27", app: "a", model: "m1", speed: "fast", tokens: t(10), cost: cost(6, 3) },
        { day: "2026-11-27", app: "b", model: "m2", speed: "standard", tokens: t(5), cost: null },
        { day: "2026-10-01", app: "b", model: "m2", speed: "standard", tokens: t(99), cost: cost(99) },
      ],
      sessions: { a: { "2026-11-27": 2, "2026-10-01": 5 }, b: { "2026-11-27": 1 } },
    },
  };
  assert.equal(rangeStart("7d", "2026-11-27"), "2026-11-21");
  assert.equal(rangeStart("month", "2026-11-27"), "2026-11-01");
  const s = summarize(report, "2026-11-01", "2026-11-27");
  assert.equal(s.days.length, 27);
  assert.deepEqual(s.tools.map((x: any) => [x.usd, x.sessions, x.priced]), [[10, 2, true], [0, 1, false]]);
  assert.deepEqual([s.totals.usd, s.totals.premium, s.totals.saved, s.totals.priced], [10, 3, 2, false]);
  assert.deepEqual([s.bySpeed.standard, s.bySpeed.fast], [4, 6]);
  assert.deepEqual(s.models.map((m: any) => [m.model, m.priced]), [["m1", true], ["m2", false]]);
});
