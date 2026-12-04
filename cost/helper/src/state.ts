import { mkdir, open, readFile, rm, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { readJson, writeJson } from "./files.ts";
import type { Cursor } from "./reader.ts";
import type { Tokens } from "./types.ts";

// 5: buckets carry the speed tier, and days go back HISTORY_DAYS rather than to the 1st.
const VERSION = 5;
// Above the panel's 60 s helper timeout, so a slow run's lock is never taken as abandoned.
const LOCK_STALE_MS = 90_000;
const LOCK_WAIT_MS = 30_000;

export interface FileState extends Cursor {
  /** The adapter whose log this is. */
  app: string;
  memo: Record<string, any>;
  /**
   * Local day (YYYY-MM-DD) → pricing bucket (model, or model|long) → tokens, for this month.
   * Kept here so the month survives the tools deleting or archiving their logs.
   */
  days: Record<string, Record<string, Tokens>>;
  usedAt: number;
}

export interface State {
  version: number;
  files: Record<string, FileState>;
}

export async function loadState(path: string): Promise<State> {
  const s = await readJson<State | null>(path, null);
  return s?.version === VERSION ? s : { version: VERSION, files: {} };
}

export const saveState = writeJson;

/** Whether the process that wrote this lock is gone (quit or killed mid-run). */
async function abandoned(path: string): Promise<boolean> {
  const pid = Number(await readFile(path, "utf8").catch(() => ""));
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (e: any) {
    return e.code === "ESRCH";
  }
}

/** Serializes concurrent runs (two panel copies refreshing at once). Returns a release function. */
export async function lock(path: string): Promise<() => Promise<void>> {
  await mkdir(dirname(path), { recursive: true });
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      const f = await open(path, "wx");
      await f.writeFile(String(process.pid));
      await f.close();
      return () => rm(path, { force: true });
    } catch (e: any) {
      if (e.code !== "EEXIST") throw e;
      const age = await stat(path).then((s) => Date.now() - s.mtimeMs, () => 0);
      if (age > LOCK_STALE_MS || (await abandoned(path))) await rm(path, { force: true });
      else if (Date.now() > deadline) throw new Error("another herdr-cost run holds the lock");
      else await new Promise((r) => setTimeout(r, 50));
    }
  }
}
