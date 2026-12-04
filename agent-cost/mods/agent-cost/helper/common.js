// Small pieces the adapters, pricing and the CLI share: tokens, limits, days and JSON files.

import { glob, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const HOUR = 3600_000;
export const DAY = 24 * HOUR;
export const SESSION_MS = 5 * HOUR;
export const WEEK_MS = 7 * DAY;

export function context() {
  const env = process.env;
  const home = homedir();
  return {
    cacheDir: env.HERDR_COST_CACHE || join(home, "Library", "Caches", "herdr-cost"),
    claudeDir: env.CLAUDE_CONFIG_DIR || join(home, ".claude"),
    codexDir: env.CODEX_HOME || join(home, ".codex"),
  };
}

/** The service tier a request ran at. Codex says "priority" for Fast, "default" for standard. */
export function speedOf(tier) {
  if (tier === "priority" || tier === "fast") return "fast";
  if (tier === "ultrafast" || tier === "flex") return tier;
  return "standard";
}

export const emptyTokens = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 });

export function addTokens(into, tokens) {
  for (const k of Object.keys(into)) into[k] += tokens[k];
  return into;
}

function windowLabel(windowMs) {
  if (windowMs === SESSION_MS) return "Session";
  if (windowMs === WEEK_MS) return "Weekly";
  return windowMs % DAY === 0 ? `${windowMs / DAY}-day` : `${Math.round(windowMs / HOUR)}-hour`;
}

/** A limit window from a tool's raw numbers, or nothing when the tool didn't report a percentage. */
export function limit(pct, resetsAt, windowMs) {
  if (typeof pct !== "number" || !windowMs) return [];
  return [{ label: windowLabel(windowMs), usedPct: pct, resetsAt, windowMs }];
}

export const localDay = (ms) => new Date(ms).toLocaleDateString("en-CA");

/** A log line as JSON, or null for a line that isn't (a log can end mid-write or hold junk). */
export function parseLine(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

export const errorText = (e) => String(e?.message ?? e);

export async function readJson(path, fallback) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return fallback;
  }
}

/** Written to a temporary file and renamed, so readers never see half a file. */
export async function writeJson(path, value) {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(value));
  await rename(tmp, path);
}

/** Files matching `pattern` under `cwd` modified at or after `sinceMs`. */
export async function filesSince(cwd, pattern, sinceMs) {
  const paths = [];
  for await (const p of glob(pattern, { cwd })) paths.push(join(cwd, p));
  const fresh = await Promise.all(paths.map(async (p) => ((await stat(p).catch(() => null))?.mtimeMs ?? 0) >= sinceMs));
  return paths.filter((_, i) => fresh[i]);
}
