import { join } from "node:path";
import { filesSince } from "../files.ts";
import { limit, speedOf, WEEK_MS, type Adapter, type Limit, type UsageEvent } from "../types.ts";

const PLAN_WORDS: Record<string, string> = { prolite: "Pro Lite", pro: "Pro", plus: "Plus", business: "Business", team: "Team", enterprise: "Enterprise", edu: "Edu", free: "Free" };
const planName = (t: unknown) =>
  typeof t === "string" ? t.replace(/^self_serve_/, "").split("_").map((w) => PLAN_WORDS[w] ?? w).join(" ") : null;

const limitsOf = (rl: any, at: number): Limit[] =>
  [rl?.primary, rl?.secondary].flatMap((w) => limit(w?.used_percent, w?.resets_at * 1000, (w?.window_minutes ?? 0) * 60_000, at));

export const codex: Adapter = {
  app: "codex",
  label: "Codex",
  program: "codex",
  color: "#7fa7e6",

  watch: (ctx) => [{ dir: join(ctx.codexDir, "sessions"), suffix: ".jsonl" }],

  // At least a week back: Codex reports its limits only inside its logs, so the newest
  // rate_limits may be in an older file. Finished logs are archived as `.zst`.
  async logFiles(since, ctx) {
    const files = await filesSince(join(ctx.codexDir, "sessions"), "*/*/*/rollout-*.jsonl{,.zst}", Math.min(since, Date.now() - WEEK_MS));
    const plain = new Set(files.filter((f) => f.endsWith(".jsonl")));
    // Mid-archive both exist; they hold the same log.
    return files.filter((f) => !f.endsWith(".zst") || !plain.has(f.slice(0, -4)));
  },

  parse(lines, memo) {
    const events: UsageEvent[] = [];
    for (const line of lines) {
      // The model is set per turn; the tier per thread, again whenever it changes.
      if (line.includes('"turn_context"') || line.includes('"thread_settings_applied"')) {
        try {
          const p = JSON.parse(line)?.payload;
          const settings = p?.thread_settings ?? p;
          if (typeof settings?.model === "string") memo.model = settings.model;
          if (settings?.service_tier !== undefined) memo.speed = speedOf(settings.service_tier);
        } catch {}
        continue;
      }
      if (!line.includes('"token_count"')) continue;
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      const at = Date.parse(row?.timestamp);
      const rl = row?.payload?.rate_limits;
      if (rl?.primary) memo.limits = { rl, at };

      const info = row?.payload?.info;
      const total = info?.total_token_usage;
      if (!total) continue;
      let prev = memo.prev as Record<string, number> | undefined;
      // A smaller running total means the counter restarted.
      if (prev && (total.total_tokens ?? 0) < (prev.total_tokens ?? 0)) prev = undefined;
      const d = (k: string) => Math.max(0, (total[k] ?? 0) - (prev?.[k] ?? 0));
      memo.prev = total;

      const cached = d("cached_input_tokens");
      const write = d("cache_write_input_tokens");
      // Codex's input_tokens already includes cached and cache-write tokens, and
      // output_tokens already includes reasoning_output_tokens (total = input + output).
      const tokens = {
        input: Math.max(0, d("input_tokens") - cached - write),
        output: d("output_tokens"),
        cacheRead: cached,
        cacheWrite5m: write,
        cacheWrite1h: 0,
      };
      if (!tokens.input && !tokens.output && !tokens.cacheRead && !tokens.cacheWrite5m) continue;
      events.push({ at, model: memo.model ?? "unknown", tokens, promptTokens: info.last_token_usage?.input_tokens ?? 0, speed: memo.speed ?? "standard" });
    }
    return events;
  },

  async subscription(_ctx, memos) {
    const newest = memos.map((m) => m.limits).filter(Boolean).sort((a, b) => b.at - a.at)[0];
    if (!newest) return { plan: null, limits: [], note: "No Codex limits reported in the last week." };
    return { plan: planName(newest.rl.plan_type), limits: limitsOf(newest.rl, newest.at) };
  },
};
