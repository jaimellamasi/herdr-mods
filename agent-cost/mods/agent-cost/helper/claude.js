// Claude Code: requests from its session logs, plan from ~/.claude.json, limits from the
// JSON its status line command is given (saved there by install-statusline.js).

import { stat } from "node:fs/promises";
import { join } from "node:path";
import { filesSince, limit, readJson, SESSION_MS, speedOf, WEEK_MS } from "./common.js";

/** Written by the status line command install-statusline.js sets up: the JSON Claude Code passes it. */
export const STATUSLINE_FILE = "claude-statusline.json";

const ORG = { claude_max: "Max", claude_pro: "Pro", claude_team: "Team", claude_enterprise: "Enterprise" };

async function plan(ctx) {
  const accountFile = process.env.CLAUDE_CONFIG_DIR ? join(ctx.claudeDir, ".claude.json") : join(ctx.home, ".claude.json");
  const a = (await readJson(accountFile, {}))?.oauthAccount;
  const org = ORG[a?.organizationType];
  const multiple = /max_(\d+x)/.exec(a?.userRateLimitTier ?? "")?.[1];
  const tier = multiple ? `Max ${multiple}` : undefined;
  // "Max · Max 5x" says Max twice.
  if (tier && (!org || tier.startsWith(org))) return tier;
  return [org, tier].filter(Boolean).join(" · ") || null;
}

const seconds = (s) => s * 1000;

function fromStatusLine(rl, at) {
  return [
    ...limit(rl?.five_hour?.used_percentage, seconds(rl?.five_hour?.resets_at), SESSION_MS, at),
    ...limit(rl?.seven_day?.used_percentage, seconds(rl?.seven_day?.resets_at), WEEK_MS, at),
  ];
}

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

  async subscription(ctx) {
    const planName = await plan(ctx);
    const path = join(ctx.cacheDir, STATUSLINE_FILE);
    const st = await stat(path).catch(() => null);
    const limits = st ? fromStatusLine((await readJson(path, {}))?.rate_limits, st.mtimeMs) : [];
    if (limits.length) return { plan: planName, limits };
    if (st) return { plan: planName, limits: [], note: "Claude Code hasn't reported limits yet: they arrive after its next reply." };
    return { plan: planName, limits: [], note: "Claude Code passes its limits only to its status line command.", needsStatusLine: true };
  },
};
