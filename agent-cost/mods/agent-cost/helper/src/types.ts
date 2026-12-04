export interface Tokens {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
}

/** The service tier a request ran at; anything but standard costs more (or, for flex, less). */
export type Speed = "standard" | "fast" | "ultrafast" | "flex";

/** A tool's own name for its tier: Codex says "priority" for Fast, "default" for standard. */
export function speedOf(tier: unknown): Speed {
  if (tier === "priority" || tier === "fast") return "fast";
  if (tier === "ultrafast" || tier === "flex") return tier;
  return "standard";
}

export interface UsageEvent {
  /** Epoch ms of the request. */
  at: number;
  model: string;
  tokens: Tokens;
  /** Prompt size of the request, for long-context price tiers. */
  promptTokens: number;
  speed: Speed;
}

/** One subscription limit window, e.g. Claude's 5-hour session or Codex's week. */
export interface Limit {
  label: string;
  usedPct: number;
  /** Epoch ms. */
  resetsAt: number;
  windowMs: number;
  /** When the tool last reported this number (epoch ms). */
  updatedAt: number;
}

export interface Subscription {
  plan: string | null;
  limits: Limit[];
  /** Why limits are missing or old, for the panel to show. */
  note?: string;
  /** Limits need Claude Code's status line wrapped: the panel offers a button for it. */
  needsStatusLine?: boolean;
}

export interface Context {
  home: string;
  cacheDir: string;
  claudeDir: string;
  codexDir: string;
  settings: {
    /** Also ask Anthropic's undocumented oauth/usage endpoint, for per-model weekly limits. */
    claudeUsageApi?: boolean;
  };
}

/** A folder the panel should watch, and the file-name ending that matters in it. */
export interface Watch {
  dir: string;
  suffix: string;
}

export interface Adapter {
  app: string;
  label: string;
  /** The tool's key in Herdr's program table, for its icon. */
  program: string;
  color: string;
  watch(ctx: Context): Watch[];
  /** Log files to read: those that may hold requests since `since`, and anything `subscription` needs. */
  logFiles(since: number, ctx: Context): Promise<string[]>;
  /** Parses complete lines appended to a log. `memo` persists between calls for the same file. */
  parse(lines: string[], memo: Record<string, any>): UsageEvent[];
  /** `memos` are the parse memos of the files `logFiles` returned. */
  subscription(ctx: Context, memos: Record<string, any>[]): Promise<Subscription>;
}

export const emptyTokens = (): Tokens => ({ input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 });

export function addTokens(into: Tokens, t: Tokens): Tokens {
  for (const k of Object.keys(into) as (keyof Tokens)[]) into[k] += t[k];
  return into;
}

export const HOUR = 3600_000;
export const DAY = 24 * HOUR;
export const SESSION_MS = 5 * HOUR;
export const WEEK_MS = 7 * DAY;

export function windowLabel(windowMs: number): string {
  if (windowMs === SESSION_MS) return "Session";
  if (windowMs === WEEK_MS) return "Weekly";
  return windowMs % DAY === 0 ? `${windowMs / DAY}-day` : `${Math.round(windowMs / HOUR)}-hour`;
}

/** A limit from a tool's raw numbers, or nothing when the tool didn't report a percentage. */
export function limit(pct: unknown, resetsAt: number, windowMs: number, updatedAt: number, scope?: string): Limit[] {
  if (typeof pct !== "number" || !windowMs) return [];
  const label = scope ? `${windowLabel(windowMs)} · ${scope}` : windowLabel(windowMs);
  return [{ label, usedPct: pct, resetsAt, windowMs, updatedAt }];
}

export const localDay = (ms: number) => new Date(ms).toLocaleDateString("en-CA");

export const errorText = (e: any) => String(e?.message ?? e);
