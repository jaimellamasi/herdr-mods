// Subscription limits and API-equivalent cost for each agent tool.
// The numbers come from the herdr-cost helper (cost/helper/ in the herdr-mods repo).
//
// One mod, three views: the side panel; the compact sidebar pane (a layout block with
// `"props": { "compact": true }`); and, opened as an overlay (a header click or `mod.open cost`),
// the dashboard.

import { View } from "gpui-kit";
import { checking, openOverlay, props, theme } from "herdr";
import { renderCompact } from "./compact.js";
import { renderDashboard } from "./dashboard.js";
import { renderPanel } from "./panel.js";
import { Runner } from "./runner.js";

const REDRAW_MS = 60_000;
// Matches mod.json's overlay, which `mod.open cost` uses.
const OVERLAY = { width: 0.85, height: 0.88 };

export default class Cost extends View {
  init(_props, cx) {
    this.dashboard = Boolean(props()?.overlay);
    this.compact = !this.dashboard && Boolean(props()?.compact);
    this.runner = new Runner(this.dashboard ? ["--history"] : []);
    this.hovered = null;
    this.range = "30d";
    this.breakdown = "model";
    this.hoverDay = null;
    if (checking()) return;
    this.runner.start(cx);
    // Countdowns move with time, not with data.
    cx.timer.every(REDRAW_MS, (cx) => cx.notify());
  }

  openDashboard() {
    openOverlay({ mod: "cost", kind: "dialog", width: OVERLAY.width, height: OVERLAY.height });
  }

  hover(id) {
    return (on, cx) => {
      if (on) this.hovered = id;
      else if (this.hovered === id) this.hovered = null;
      cx.notify();
    };
  }

  render(_cx) {
    const t = theme();
    if (this.dashboard) return renderDashboard(this, t);
    if (this.compact) return renderCompact(this, t);
    return renderPanel(this, t);
  }
}
