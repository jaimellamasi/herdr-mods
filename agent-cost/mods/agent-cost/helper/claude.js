// Claude Code: requests from its session logs, limits from the JSON its status line command
// is given (saved there by install-statusline.js).

import { join } from "node:path";
import { filesSince, limit, readJson, SESSION_MS, speedOf, WEEK_MS } from "./common.js";

/** Written by the status line command install-statusline.js sets up: the JSON Claude Code passes it. */
export const STATUSLINE_FILE = "claude-statusline.json";

const fromStatusLine = (rl) => [
  ...limit(rl?.five_hour?.used_percentage, rl?.five_hour?.resets_at * 1000, SESSION_MS),
  ...limit(rl?.seven_day?.used_percentage, rl?.seven_day?.resets_at * 1000, WEEK_MS),
];

export const claude = {
  app: "claude-code",
  label: "Claude",
  program: "claude",
  color: "#e3a68c",

  watch: (ctx) => [
    { dir: join(ctx.claudeDir, "projects"), suffix: ".jsonl" },
    { dir: ctx.cacheDir, suffix: `/${STATUSLINE_FILE}` },
  ],

  logFiles: (since, ctx) => filesSince(join(ctx.claudeDir, "projects"), "*/{*.jsonl,*/subagents/*.jsonl}", since),

  parse(lines, memo) {
    const events = [];
    for (const line of lines) {
      if (!line.includes('"usage"')) continue;
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      const msg = row?.message;
      const u = msg?.usage;
      if (row?.type !== "assistant" || !u || !msg.model || msg.model === "<synthetic>") continue;
      // One reply is written as several consecutive lines (one per content block) that all repeat its usage.
      const key = `${msg.id}:${row.requestId ?? ""}`;
      if (msg.id && key === memo.last) continue;
      memo.last = key;

      const write = u.cache_creation_input_tokens ?? 0;
      const write1h = Math.min(write, u.cache_creation?.ephemeral_1h_input_tokens ?? 0);
      const tokens = {
        input: u.input_tokens ?? 0,
        output: u.output_tokens ?? 0,
        cacheRead: u.cache_read_input_tokens ?? 0,
        cacheWrite5m: write - write1h,
        cacheWrite1h: write1h,
      };
      events.push({ at: Date.parse(row.timestamp), model: msg.model, tokens, promptTokens: tokens.input + tokens.cacheRead + write, speed: speedOf(u.speed) });
    }
    return events;
  },

  // Until the status line saves its input there is no file, and the pane offers to set it up.
  async subscription(ctx) {
    const saved = await readJson(join(ctx.cacheDir, STATUSLINE_FILE), null);
    if (!saved) return { limits: [], needsStatusLine: true };
    return { limits: fromStatusLine(saved.rate_limits) };
  },
};
