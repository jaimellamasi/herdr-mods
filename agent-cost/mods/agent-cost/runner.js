// Runs the helper (helper/ in this mod's folder) whenever an agent's logs change, and keeps its last report.

import { appHome, exec, knownAgents, watchFolder } from "herdr";

/** This mod's folder name: rename it here too if the folder is renamed. */
export const MOD = "agent-cost";

const DEBOUNCE_MS = 300;
const MIN_GAP_MS = 1500;
// The watches catch every change; this only covers one they miss.
const BACKSTOP_MS = 5 * 60_000;
const HELPER_TIMEOUT_MS = 60_000;
const NODE_HINT = "needs Node 22.18 or newer on your PATH";

const helperPath = (file) => `${appHome()}/mods/${MOD}/helper/${file}`;

const lastLine = (r) => r.stderr.trim().split("\n").pop();

export class Runner {
  constructor(args) {
    this.args = args;
    this.report = null;
    this.output = "";
    this.error = null;
    this.programs = new Map();
    this.watching = false;
    this.running = false;
    this.pending = false;
    this.lastRun = 0;
  }

  start(cx) {
    cx.spawn(async (cx) => {
      const programs = await knownAgents().catch(() => []);
      this.programs = new Map(programs.map((p) => [p.key, p]));
      this.refresh(cx);
    });
    cx.timer.every(BACKSTOP_MS, (cx) => this.refresh(cx));
  }

  watch(dir, suffix, cx) {
    cx.spawn(async (cx) => {
      for (;;) {
        const changed = await watchFolder(dir).catch(() => null);
        // Rejected (no such folder) or cancelled (this copy closed).
        if (!changed?.length) return;
        if (changed.some((p) => p.endsWith(suffix))) this.schedule(cx);
      }
    });
  }

  schedule(cx) {
    if (this.pending) return;
    this.pending = true;
    cx.timer.after(Math.max(DEBOUNCE_MS, this.lastRun + MIN_GAP_MS - Date.now()), (cx) => {
      this.pending = false;
      this.refresh(cx);
    });
  }

  refresh(cx) {
    if (this.running) return this.schedule(cx);
    this.running = true;
    this.lastRun = Date.now();
    cx.spawn(async (cx) => {
      let error = null;
      try {
        const r = await exec("node", [helperPath("run.mjs"), ...this.args], { timeout: HELPER_TIMEOUT_MS });
        if (r.code !== 0) throw new Error(lastLine(r) || `helper exited ${r.code}`);
        if (r.stdout !== this.output) {
          this.output = r.stdout;
          this.report = JSON.parse(r.stdout);
          cx.notify();
        }
        if (!this.watching) {
          this.watching = true;
          for (const w of this.report.watch) this.watch(w.dir, w.suffix, cx);
        }
      } catch (e) {
        error = `${e?.message ?? e} (the helper ${NODE_HINT})`;
      } finally {
        this.running = false;
        if (error !== this.error) {
          this.error = error;
          cx.notify();
        }
      }
    });
  }

  /** Wraps Claude Code's status line command so it also saves the limits Claude Code passes it. */
  shareClaudeLimits(cx) {
    cx.spawn(async (cx) => {
      const r = await exec("node", [helperPath("src/install-statusline.ts")]).catch((e) => ({ code: 1, stderr: String(e?.message ?? e) }));
      this.error = r.code === 0 ? null : `Couldn't change Claude's status line: ${lastLine(r) || NODE_HINT}`;
      cx.notify();
      this.refresh(cx);
    });
  }
}
