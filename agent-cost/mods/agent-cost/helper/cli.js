// Prints, per agent tool, the subscription limits it last reported, and every day of the last
// HISTORY_DAYS by tool, model and speed with its API-equivalent cost, from every log on this
// computer. --pretty indents it.
//
// Each run reads the state, adds what the logs gained since, and writes the state back in one
// rename, so runs that overlap (two views refreshing at once) can't count a request twice.
//
// An adapter (claude.js, codex.js) is { app, label, program, color } plus:
//   watch(ctx): [{ dir, suffix }], the folders whose changes mean a rerun;
//   logFiles(since, ctx): the log paths to read;
//   parse(lines, memo): the requests in newly appended lines, as { at, model, tokens, promptTokens, speed };
//     `memo` is kept per log between runs;
//   subscription(ctx, memos): { limits, needsStatusLine? }.

import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { claude } from "./claude.js";
import { codex } from "./codex.js";
import { addTokens, context, DAY, emptyTokens, errorText, localDay, readJson, WEEK_MS, writeJson } from "./common.js";
import { bucketOf, costParts, loadPrices, parseBucket } from "./pricing.js";
import { readNewLines } from "./reader.js";

const ADAPTERS = [codex, claude];
const OVERRIDES = fileURLToPath(new URL("../prices.json", import.meta.url));
// Kept even after a tool deletes its logs (Claude Code does after 30 days by default).
const HISTORY_DAYS = 90;
// 5: buckets carry the speed tier, and days go back HISTORY_DAYS rather than to the 1st.
const STATE_VERSION = 5;

async function loadState(path) {
  const s = await readJson(path, null);
  return s?.version === STATE_VERSION ? s : { version: STATE_VERSION, files: {} };
}

/** An archived log keeps its place: it holds the same bytes as the log it replaced. */
const logKey = (path) => path.replace(/\.zst$/, "");

async function readLogs(adapter, ctx, state, prices, now, since) {
  const firstDay = localDay(since);
  const files = await adapter.logFiles(since, ctx);
  return Promise.all(files.map(async (path) => {
    const fs = (state.files[logKey(path)] ??= { app: adapter.app, ino: 0, offset: 0, memo: {}, days: {}, usedAt: now });
    fs.usedAt = now;
    const { lines, restarted } = await readNewLines(path, fs);
    if (restarted) {
      fs.memo = {};
      fs.days = {};
    }
    for (const e of adapter.parse(lines, fs.memo)) {
      const day = localDay(e.at);
      if (!(day >= firstDay)) continue;
      addTokens(((fs.days[day] ??= {})[bucketOf(prices, e.model, e.promptTokens, e.speed)] ??= emptyTokens()), e.tokens);
    }
    return fs;
  }));
}

const round = (n) => Math.round(n * 1e6) / 1e6;

/**
 * Every day's tokens and cost by tool, model and speed, and for each tool how many sessions
 * were last active on each day (a session is a log; Claude's subagent logs belong to theirs).
 */
function history(state, prices) {
  const byKey = new Map();
  const sessions = {};
  for (const [path, fs] of Object.entries(state.files)) {
    const days = Object.keys(fs.days);
    if (!days.length) continue;
    if (!path.includes("/subagents/")) {
      const last = days.sort().at(-1);
      (sessions[fs.app] ??= {})[last] = (sessions[fs.app][last] ?? 0) + 1;
    }
    for (const [day, buckets] of Object.entries(fs.days)) {
      for (const [bucket, tokens] of Object.entries(buckets)) {
        const key = `${day}|${fs.app}|${bucket}`;
        if (!byKey.has(key)) byKey.set(key, { day, app: fs.app, bucket, tokens: emptyTokens() });
        addTokens(byKey.get(key).tokens, tokens);
      }
    }
  }
  const rows = [...byKey.values()].map(({ day, app, bucket, tokens }) => {
    const { model, speed } = parseBucket(bucket);
    const c = costParts(prices, bucket, tokens);
    return { day, app, model, speed, tokens, cost: c && Object.fromEntries(Object.entries(c).map(([k, v]) => [k, round(v)])) };
  });
  return { rows, sessions };
}

async function main() {
  const now = Date.now();
  const since = new Date(now - (HISTORY_DAYS - 1) * DAY).setHours(0, 0, 0, 0);
  const ctx = context();
  const statePath = join(ctx.cacheDir, "state.json");
  const [state, prices] = await Promise.all([loadState(statePath), loadPrices(ctx.cacheDir, OVERRIDES)]);

  const tools = await Promise.all(ADAPTERS.map(async (adapter) => {
    const { app, label, program, color } = adapter;
    try {
      const read = await readLogs(adapter, ctx, state, prices, now, since);
      return { app, label, program, color, ...(await adapter.subscription(ctx, read.map((f) => f.memo))) };
    } catch (e) {
      return { app, label, program, color, limits: [], error: errorText(e) };
    }
  }));

  const firstDay = localDay(since);
  for (const [key, fs] of Object.entries(state.files)) {
    for (const day of Object.keys(fs.days)) if (day < firstDay) delete fs.days[day];
    if (!Object.keys(fs.days).length && now - fs.usedAt > WEEK_MS) delete state.files[key];
  }
  await writeJson(statePath, state);

  const report = { tools, watch: ADAPTERS.flatMap((a) => a.watch(ctx)), history: history(state, prices) };
  process.stdout.write(`${JSON.stringify(report, null, process.argv.includes("--pretty") ? 2 : 0)}\n`);
}

main().catch((e) => {
  // The mod shows the last line, so the message goes after the stack.
  process.stderr.write(`${e?.stack ?? ""}\nagent-cost: ${e?.message ?? e}\n`);
  process.exit(1);
});
