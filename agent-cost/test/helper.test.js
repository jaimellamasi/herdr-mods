import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { appendFile, copyFile, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { zstdCompressSync } from "node:zlib";
import { after, afterEach, describe, it, mock } from "node:test";
import { claude } from "../mods/agent-cost/helper/claude.js";
import { codex } from "../mods/agent-cost/helper/codex.js";
import { addTokens, emptyTokens } from "../mods/agent-cost/helper/common.js";
import { bucketOf, costParts, loadPrices, ratesOf } from "../mods/agent-cost/helper/pricing.js";
import { readNewLines } from "../mods/agent-cost/helper/reader.js";

const CLI = new URL("../mods/agent-cost/helper/cli.js", import.meta.url).pathname;
const run = promisify(execFile);

const fixture = (name) => new URL(`./fixtures/${name}`, import.meta.url);
const lines = async (name) => (await readFile(fixture(name), "utf8")).split("\n").filter(Boolean);
const sum = (events) => events.reduce((t, e) => addTokens(t, e.tokens), emptyTokens());
const tokens = (overrides) => ({ ...emptyTokens(), ...overrides });
const costOf = (table, bucket, t) => costParts(table, bucket, t)?.total ?? null;
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`);

const dirs = [];
async function tmp() {
  const dir = await mkdtemp(join(tmpdir(), "agent-cost-"));
  dirs.push(dir);
  return dir;
}
after(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

async function context() {
  const home = await tmp();
  return { cacheDir: join(home, "cache"), claudeDir: join(home, ".claude"), codexDir: join(home, ".codex") };
}

const codexTotal = (input, output = 0) =>
  JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { input_tokens: input, output_tokens: output, total_tokens: input + output } } } });
const codexSettings = (model, tier) =>
  JSON.stringify({ type: "event_msg", payload: { type: "thread_settings_applied", thread_settings: { model, service_tier: tier } } });

describe("claude adapter", () => {
  it("counts a reply once even when its usage is repeated on several lines", async () => {
    const events = claude.parse(await lines("claude.jsonl"), {});

    assert.equal(events.length, 2);
    assert.deepEqual(sum(events), { input: 15, output: 150, cacheRead: 3000, cacheWrite5m: 200, cacheWrite1h: 300 });
    assert.equal(events[0].promptTokens, 10 + 1000 + 500);
    assert.equal(events[0].at, Date.parse("2026-11-19T10:00:00.000Z"));
  });

  it("still counts a reply once when its lines are split across two reads", async () => {
    const all = await lines("claude.jsonl");
    const memo = {};

    const events = [...claude.parse(all.slice(0, 2), memo), ...claude.parse(all.slice(2), memo)];

    assert.equal(events.length, 2);
  });

  it("skips lines that aren't JSON", () => {
    assert.deepEqual(claude.parse(['{"usage": broken'], {}), []);
  });

  it("reads the speed from usage", () => {
    const line = JSON.stringify({ type: "assistant", timestamp: "2026-11-19T10:00:00Z", message: { id: "m", model: "claude-x", usage: { input_tokens: 1, output_tokens: 1, speed: "fast" } } });

    assert.equal(claude.parse([line], {})[0].speed, "fast");
  });

  it("asks for the status line until Claude Code has saved its input", async () => {
    const ctx = await context();

    assert.deepEqual(await claude.subscription(ctx, []), { limits: [], needsStatusLine: true });
  });

  it("takes the limits from the saved status line input", async () => {
    const ctx = await context();
    await mkdir(ctx.cacheDir, { recursive: true });
    await writeFile(join(ctx.cacheDir, "claude-statusline.json"), JSON.stringify({ rate_limits: { five_hour: { used_percentage: 33, resets_at: 1795100000 }, seven_day: { used_percentage: 12, resets_at: 1795600000 } } }));

    const { limits, needsStatusLine } = await claude.subscription(ctx, []);

    assert.equal(needsStatusLine, undefined);
    assert.deepEqual(limits.map((l) => [l.label, l.usedPct, l.resetsAt]), [["Session", 33, 1795100000000], ["Weekly", 12, 1795600000000]]);
  });
});

describe("codex adapter", () => {
  it("turns running totals into per-request deltas priced at the model of their turn", async () => {
    const events = codex.parse(await lines("codex.jsonl"), {});

    assert.deepEqual(events.map((e) => e.model), ["gpt-6.2-astra", "gpt-6.1-sol"]);
    assert.deepEqual(events[0].tokens, tokens({ input: 200, output: 50, cacheRead: 800 }));
    assert.deepEqual(events[1].tokens, tokens({ input: 200, output: 30, cacheRead: 1700, cacheWrite5m: 100 }));
    assert.equal(events[1].promptTokens, 2000);
    assert.equal(events[0].at, Date.parse("2026-11-19T11:00:00.000Z"));
  });

  it("doesn't count a restarted counter as negative", () => {
    const memo = {};
    codex.parse([codexTotal(5000)], memo);

    const [event] = codex.parse([codexTotal(300)], memo);

    assert.equal(event.tokens.input, 300);
  });

  it("reads the speed from the thread settings, again whenever they change", () => {
    const events = codex.parse([codexSettings("gpt-x", "priority"), codexTotal(10), codexSettings("gpt-x", "default"), codexTotal(20)], {});

    assert.deepEqual(events.map((e) => [e.model, e.speed]), [["gpt-x", "fast"], ["gpt-x", "standard"]]);
  });

  it("takes the limits from the newest rate_limits any log reported", async () => {
    const memo = {};
    codex.parse(await lines("codex.jsonl"), memo);

    const { limits } = await codex.subscription(await context(), [{}, memo]);

    assert.deepEqual(limits.map((l) => [l.label, l.usedPct, l.windowMs]), [["Weekly", 12, 7 * 86400000], ["Session", 40, 5 * 3600000]]);
    assert.equal(limits[0].resetsAt, 1795631071000);
  });

  it("has no limits when no log reported any", async () => {
    assert.deepEqual(await codex.subscription(await context(), [{}]), { limits: [] });
  });

  it("lists the last week of rollouts", async () => {
    const ctx = await context();
    const d = new Date();
    const dir = join(ctx.codexDir, "sessions", String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0"));
    await mkdir(dir, { recursive: true });
    await copyFile(fixture("codex.jsonl"), join(dir, "rollout-x.jsonl"));

    assert.deepEqual(await codex.logFiles(Date.now(), ctx), [join(dir, "rollout-x.jsonl")]);
  });
});

describe("reader", () => {
  it("leaves a half-written line for the next read", async () => {
    const path = join(await tmp(), "log.jsonl");
    await writeFile(path, '{"a":1}\n{"b":');
    const cursor = { ino: 0, offset: 0 };

    assert.deepEqual((await readNewLines(path, cursor)).lines, ['{"a":1}']);
    await appendFile(path, "2}\n");
    assert.deepEqual(await readNewLines(path, cursor), { lines: ['{"b":2}'], restarted: false });
    assert.deepEqual((await readNewLines(path, cursor)).lines, []);
  });

  it("reads a truncated log again from the start", async () => {
    const path = join(await tmp(), "log.jsonl");
    await writeFile(path, '{"a":1}\n{"b":2}\n');
    const cursor = { ino: 0, offset: 0 };
    await readNewLines(path, cursor);
    await writeFile(path, '{"c":3}\n');

    assert.deepEqual(await readNewLines(path, cursor), { lines: ['{"c":3}'], restarted: true });
  });

  it("continues an archived (.zst) log where its plain log was read", async () => {
    const plain = join(await tmp(), "rollout.jsonl");
    await writeFile(plain, '{"a":1}\n');
    const cursor = { ino: 0, offset: 0 };
    await readNewLines(plain, cursor);
    await writeFile(`${plain}.zst`, zstdCompressSync(Buffer.from('{"a":1}\n{"b":2}\n')));

    assert.deepEqual(await readNewLines(`${plain}.zst`, cursor), { lines: ['{"b":2}'], restarted: false });
    assert.deepEqual((await readNewLines(`${plain}.zst`, cursor)).lines, []);
  });

  it("gives the same tokens line by line as in one read", async () => {
    const path = join(await tmp(), "c.jsonl");
    await writeFile(path, "");
    const cursor = { ino: 0, offset: 0 };
    const memo = {};
    const events = [];

    for (const l of await lines("claude.jsonl")) {
      await appendFile(path, `${l}\n`);
      events.push(...claude.parse((await readNewLines(path, cursor)).lines, memo));
    }

    assert.deepEqual(sum(events), sum(claude.parse(await lines("claude.jsonl"), {})));
  });
});

const TABLE = {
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
const MILLION = 1_000_000;

describe("pricing", () => {
  it("charges each token kind at its own rate", () => {
    const t = tokens({ input: MILLION, output: MILLION, cacheRead: MILLION, cacheWrite5m: MILLION, cacheWrite1h: MILLION });

    near(costOf(TABLE, "claude-x", t), 1 + 2 + 0.1 + 1.25 + 2);
  });

  it("puts long prompts in the long-context bucket, at its rates", () => {
    assert.equal(bucketOf(TABLE, "gpt-x", 100_000), "gpt-x");
    assert.equal(bucketOf(TABLE, "gpt-x", 300_000), "gpt-x|long");
    assert.equal(bucketOf(TABLE, "claude-x", 900_000), "claude-x");
    near(costOf(TABLE, "gpt-x|long", tokens({ input: MILLION, output: MILLION })), 8);
  });

  it("leaves unknown models unpriced rather than guessing", () => {
    assert.equal(costOf(TABLE, "mystery-model", emptyTokens()), null);
  });

  it("falls back from a dated id to the base id", () => {
    assert.ok(ratesOf(TABLE, "claude-x-20260101"));
  });

  it("prices Fast at the model's own priority rates, or at its multiplier", () => {
    const t = tokens({ input: MILLION, output: MILLION });

    assert.equal(bucketOf(TABLE, "gpt-x", 100, "fast"), "gpt-x|fast");
    assert.equal(bucketOf(TABLE, "gpt-x", 300_000, "fast"), "gpt-x|long|fast");
    near(costOf(TABLE, "gpt-x|fast", t), 10);
    near(costOf(TABLE, "claude-f|fast", t), 18);
  });

  it("reports the Fast premium and what caching saved", () => {
    const c = costParts(TABLE, "gpt-x|fast", tokens({ input: MILLION, output: MILLION, cacheRead: MILLION }));

    near(c.total - c.standard, 5);
    near(c.saved, 1.9);
  });
});

describe("price list", () => {
  afterEach(() => mock.restoreAll());

  async function overridesIn(dir, overrides = {}) {
    const path = join(dir, "prices.json");
    await writeFile(path, JSON.stringify({ $comment: "ignored", ...overrides }));
    return path;
  }

  it("keeps only the prices an agent pays, and lets prices.json override them", async () => {
    const dir = await tmp();
    const raw = {
      "claude-x": { input_cost_per_token: 1, output_cost_per_token: 2, input_cost_per_token_batches: 9, provider_specific_entry: { fast: 6 } },
      "openai/gpt-x": { input_cost_per_token: 3, max_tokens: 100 },
      "bedrock/claude-x": { input_cost_per_token: 9 },
      "no-input-price": { output_cost_per_token: 1 },
    };
    mock.method(globalThis, "fetch", async () => ({ ok: true, json: async () => raw }));

    const prices = await loadPrices(dir, await overridesIn(dir, { "gpt-x": { input_cost_per_token: 4 } }));

    assert.deepEqual(prices, {
      "claude-x": { input_cost_per_token: 1, output_cost_per_token: 2, fast_multiplier: 6 },
      "openai/gpt-x": { input_cost_per_token: 3 },
      "gpt-x": { input_cost_per_token: 4 },
    });
  });

  it("uses the downloaded copy for a day without downloading again", async () => {
    const dir = await tmp();
    await writeFile(join(dir, "litellm-prices-v2.json"), JSON.stringify({ m: { input_cost_per_token: 1 } }));
    const fetch = mock.method(globalThis, "fetch", async () => assert.fail("downloaded again"));

    assert.deepEqual(await loadPrices(dir, await overridesIn(dir)), { m: { input_cost_per_token: 1 } });
    assert.equal(fetch.mock.callCount(), 0);
  });

  it("keeps the old copy when the download fails", async () => {
    const dir = await tmp();
    const cached = join(dir, "litellm-prices-v2.json");
    await writeFile(cached, JSON.stringify({ m: { input_cost_per_token: 1 } }));
    const twoDaysAgo = new Date(Date.now() - 2 * 86400000);
    await utimes(cached, twoDaysAgo, twoDaysAgo);
    mock.method(globalThis, "fetch", async () => ({ ok: false, status: 503 }));

    assert.deepEqual(await loadPrices(dir, await overridesIn(dir)), { m: { input_cost_per_token: 1 } });
  });
});

describe("cli", () => {
  async function home() {
    const dir = await tmp();
    const env = { ...process.env, CLAUDE_CONFIG_DIR: join(dir, ".claude"), CODEX_HOME: join(dir, ".codex"), HERDR_COST_CACHE: join(dir, "cache") };
    const today = new Date().toISOString().slice(0, 10);
    await mkdir(join(dir, ".claude", "projects", "p"), { recursive: true });
    await writeFile(join(dir, ".claude", "projects", "p", "s.jsonl"), (await readFile(fixture("claude.jsonl"), "utf8")).replaceAll("2026-11-19", today));
    // A fresh price list, so the run doesn't download LiteLLM's.
    await mkdir(join(dir, "cache"));
    await writeFile(join(dir, "cache", "litellm-prices-v2.json"), "{}");
    return { dir, env };
  }
  const report = async (env) => JSON.parse((await run(process.execPath, [CLI], { env })).stdout);

  it("never counts a request twice when runs overlap", async () => {
    const { env } = await home();

    await Promise.all([report(env), report(env), report(env)]);
    const { history } = await report(env);

    assert.equal(history.rows.reduce((n, r) => n + r.tokens.output, 0), 150);
  });

  it("reports each tool's limits, the folders to watch, and the history rows", async () => {
    const { env } = await home();

    const r = await report(env);

    assert.deepEqual(r.tools.map((t) => [t.app, t.needsStatusLine ?? false]), [["codex", false], ["claude-code", true]]);
    assert.ok(r.watch.some((w) => w.dir.endsWith("/.claude/projects") && w.suffix === ".jsonl"));
    assert.deepEqual(r.history.rows.map((row) => [row.app, row.model, row.cost]), [["claude-code", "claude-opus-5-5", null]]);
  });

  it("exits 1 with the reason on the last line of stderr", async () => {
    const { dir, env } = await home();
    await writeFile(join(dir, "not-a-folder"), "");

    const failed = await run(process.execPath, [CLI], { env: { ...env, HERDR_COST_CACHE: join(dir, "not-a-folder") } }).catch((e) => e);

    assert.equal(failed.code, 1);
    assert.match(failed.stderr.trim().split("\n").at(-1), /^agent-cost: /);
  });
});
