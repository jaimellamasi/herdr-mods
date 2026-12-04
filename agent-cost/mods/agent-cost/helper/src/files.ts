import { glob, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { Context } from "./types.ts";

export async function readJson<T>(path: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return fallback;
  }
}

/** Written to a temporary file and renamed, so readers never see half a file. */
export async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(value));
  await rename(tmp, path);
}

/** Files matching `pattern` under `cwd` modified at or after `sinceMs`. */
export async function filesSince(cwd: string, pattern: string, sinceMs: number): Promise<string[]> {
  const paths: string[] = [];
  for await (const p of glob(pattern, { cwd })) paths.push(join(cwd, p));
  const fresh = await Promise.all(paths.map(async (p) => ((await stat(p).catch(() => null))?.mtimeMs ?? 0) >= sinceMs));
  return paths.filter((_, i) => fresh[i]);
}

export async function loadContext(): Promise<Context> {
  const env = process.env;
  const home = homedir();
  const appHome = env.HERDR_APP_HOME || join(home, ".config", "herdr-app");
  return {
    home,
    cacheDir: env.HERDR_COST_CACHE || join(home, "Library", "Caches", "herdr-cost"),
    claudeDir: env.CLAUDE_CONFIG_DIR || join(home, ".claude"),
    codexDir: env.CODEX_HOME || join(home, ".codex"),
    settings: await readJson(join(appHome, "agent-cost.json"), {}),
  };
}
