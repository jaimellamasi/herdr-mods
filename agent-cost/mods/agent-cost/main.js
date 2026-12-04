// Subscription limits and API-equivalent cost for each agent tool, from the Node helper in helper/.
//
// One mod, two views: the compact pane, and the dashboard, opened as an overlay
// (a header click or `mod.open agent-cost`).

import { View } from "gpui-kit";
import { checking, openOverlay, props, theme } from "herdr";
import { renderCompact } from "./compact.js";
import { renderDashboard } from "./dashboard.js";
import { MOD, Runner } from "./runner.js";

const REDRAW_MS = 60_000;
// Matches mod.json's overlay, which `mod.open agent-cost` uses.
const OVERLAY = { width: 0.85, height: 0.88 };

export default class AgentCost extends View {
  init(_props, cx) {
    this.dashboard = Boolean(props()?.overlay);
    this.runner = new Runner();
    this.range = "30d";
    this.breakdown = "model";
    this.hoverDay = null;
    if (checking()) return;
    this.runner.start(cx);
    // Countdowns move with time, not with data.
    cx.timer.every(REDRAW_MS, (cx) => cx.notify());
  }

  openDashboard() {
    openOverlay({ mod: MOD, kind: "dialog", width: OVERLAY.width, height: OVERLAY.height });
  }

  render(_cx) {
    const t = theme();
    return this.dashboard ? renderDashboard(this, t) : renderCompact(this, t);
  }
}
