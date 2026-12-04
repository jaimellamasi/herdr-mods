import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { filesSince, readJson, writeJson } from "../files.ts";
import { errorText, limit, SESSION_MS, speedOf, WEEK_MS, type Adapter, type Context, type Limit, type UsageEvent } from "../types.ts";

const run = promisify(execFile);

const API_URL = "https://api.anthropic.com/api/oauth/usage";
const API_EVERY_MS = 3 * 60_000;
const API_RETRY_MS = 10 * 60_000;

/** Written by the status line command install-statusline.ts sets up: the JSON Claude Code passes it. */
export const STATUSLINE_FILE = "claude-statusline.json";

const ORG: Record<string, string> = { claude_max: "Max", claude_pro: "Pro", claude_team: "Team", claude_enterprise: "Enterprise" };

async function plan(ctx: Context): Promise<string | null> {
  const accountFile = process.env.CLAUDE_CONFIG_DIR ? join(ctx.claudeDir, ".claude.json") : join(ctx.home, ".claude.json");
  const a = (await readJson<any>(accountFile, {}))?.oauthAccount;
  const org = ORG[a?.organizationType];
  const multiple = /max_(\d+x)/.exec(a?.userRateLimitTier ?? "")?.[1];
  const tier = multiple ? `Max ${multiple}` : undefined;
  // "Max · Max 5x" says Max twice.
  if (tier && (!org || tier.startsWith(org))) return tier;
  return [org, tier].filter(Boolean).join(" · ") || null;
}

const seconds = (s: number) => s * 1000;

function fromStatusLine(rl: any, at: number): Limit[] {
  return [
    ...limit(rl?.five_hour?.used_percentage, seconds(rl?.five_hour?.resets_at), SESSION_MS, at),
    ...limit(rl?.seven_day?.used_percentage, seconds(rl?.seven_day?.resets_at), WEEK_MS, at),
  ];
}

function fromApi(u: any, at: number): Limit[] {
  if (!Array.isArray(u?.limits)) {
    return [
      ...limit(u?.five_hour?.utilization, Date.parse(u?.five_hour?.resets_at), SESSION_MS, at),
      ...limit(u?.seven_day?.utilization, Date.parse(u?.seven_day?.resets_at), WEEK_MS, at),
    ];
  }
  const windows: Record<string, number> = { session: SESSION_MS, weekly: WEEK_MS };
  return u.limits.flatMap((l: any) => limit(l.percent, Date.parse(l.resets_at), windows[l.group], at, l.scope?.model?.display_name));
}

async function oauthToken(): Promise<string> {
  const { stdout } = await run("/usr/bin/security", ["find-generic-password", "-s", "Claude Code-credentials", "-w"], { timeout: 10_000 });
  const token = JSON.parse(stdout)?.claudeAiOauth?.accessToken;
  if (!token) throw new Error("no Claude Code sign-in in the Keychain");
  return token;
}

interface ApiCache {
  data: unknown;
  fetchedAt: number;
  triedAt: number;
  error?: string;
}

/** The endpoint's last answer, fetched again when due. Never stores the token. */
async function usageApi(cacheDir: string): Promise<ApiCache> {
  const file = join(cacheDir, "claude-usage-api.json");
  const cached = await readJson<ApiCache | null>(file, null);
  if (cached && Date.now() - cached.triedAt < (cached.error ? API_RETRY_MS : API_EVERY_MS)) return cached;

  const next: ApiCache = { data: cached?.data ?? null, fetchedAt: cached?.fetchedAt ?? 0, triedAt: Date.now() };
  try {
    const res = await fetch(API_URL, {
      headers: { Authorization: `Bearer ${await oauthToken()}`, "anthropic-beta": "oauth-2025-04-20" },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`usage endpoint answered HTTP ${res.status}`);
    next.data = await res.json();
    next.fetchedAt = next.triedAt;
  } catch (e) {
    next.error = errorText(e);
  }
  await writeJson(file, next);
  return next;
}

export const claude: Adapter = {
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
    const events: UsageEvent[] = [];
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
    if (ctx.settings.claudeUsageApi) {
      const api = await usageApi(ctx.cacheDir);
      const limits = api.data ? fromApi(api.data, api.fetchedAt) : [];
      if (limits.length) return { plan: planName, limits, ...(api.error ? { note: `Usage endpoint: ${api.error}` } : {}) };
    }
    const path = join(ctx.cacheDir, STATUSLINE_FILE);
    const st = await stat(path).catch(() => null);
    const limits = st ? fromStatusLine((await readJson<any>(path, {}))?.rate_limits, st.mtimeMs) : [];
    if (limits.length) return { plan: planName, limits };
    if (st) return { plan: planName, limits: [], note: "Claude Code hasn't reported limits yet: they arrive after its next reply." };
    return { plan: planName, limits: [], note: "Claude Code passes its limits only to its status line command.", needsStatusLine: true };
  },
};
