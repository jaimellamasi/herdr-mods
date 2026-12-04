// Runs the herdr-cost helper whenever an agent's logs change, and keeps its last report.

import { appHome, exec, knownAgents, readTextFile, watchFolder } from "herdr";

const DEBOUNCE_MS = 300;
const MIN_GAP_MS = 1500;
// The watches catch every change; this only covers one they miss.
const BACKSTOP_MS = 5 * 60_000;
const HELPER_TIMEOUT_MS = 60_000;

export class Runner {
  constructor(args) {
    this.args = args;
    this.report = null;
    this.output = "";
    this.error = null;
    this.programs = new Map();
    this.config = null;
    this.watching = false;
    this.running = false;
    this.pending = false;
    this.lastRun = 0;
  }

  start(cx) {
    cx.spawn(async (cx) => {
      const [config, programs] = await Promise.all([
        readTextFile(`${appHome()}/mods/cost/config.json`).catch(() => null),
        knownAgents().catch(() => []),
      ]);
      this.programs = new Map(programs.map((p) => [p.key, p]));
      try { this.config = JSON.parse(config ?? ""); } catch { this.config = null; }
      if (!this.config?.helper) {
        this.error = "Missing config.json: run install.sh cost from the herdr-mods repo.";
        cx.notify();
        return;
      }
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
    if (!this.config?.helper) return;
    if (this.running) return this.schedule(cx);
    this.running = true;
    this.lastRun = Date.now();
    cx.spawn(async (cx) => {
      let error = null;
      try {
        const r = await exec(this.config.node, [this.config.helper, ...this.args], { timeout: HELPER_TIMEOUT_MS });
        if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || `helper exited ${r.code}`);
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
        error = `${e?.message ?? e} (node: ${this.config.node}; re-run install.sh if it moved)`;
      } finally {
        this.running = false;
        if (error !== this.error) {
          this.error = error;
          cx.notify();
        }
      }
    });
  }
}
