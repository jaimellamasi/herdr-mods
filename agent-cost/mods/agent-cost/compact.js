// The mod's main view: this month's cost per agent and model, and each agent's limits.

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { dayKey, dollars, leftLine, othersLabel, shortModel, splitMinor, sumUsd, totalOf, windowState } from "./format.js";
import { monthByModel } from "./summary.js";
import { bar, dot, shareLimitsButton } from "./ui.js";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const LOW_LEFT = 5;

function limitColor(w, tool, t) {
  if (w.left <= LOW_LEFT) return t.ansi1;
  if (w.runsOutMs !== null) return t.ansi3;
  return tool.color;
}

/** "Session ━━━━ 78% left · resets 9m", amber when the pace empties it before the reset, red when nearly empty. */
function limit(tool, l, now, t) {
  const w = windowState(l, now);
  const color = limitColor(w, tool, t);
  return h_flex().items_center().gap(6).pl(12)
    .child(div().flex_none().min_w(42).text_size(10).text_color(t.dim).child(l.label))
    .child(div().flex_1().min_w(20).child(bar(w.left, color, `${tool.color}26`, 3)))
    .child(div().flex_none().text_size(10).text_color(color === tool.color ? t.muted : color).child(leftLine(w)));
}

function modelRow(name, cost, dim, t) {
  return h_flex().items_baseline().gap(6).pl(12)
    .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(dim ? t.dim : t.muted).child(name))
    .child(div().flex_none().text_size(10.5).text_color(dim ? t.dim : t.foreground).child(cost));
}

function agent(view, tool, now, t) {
  const { major, minor } = splitMinor(tool.month);
  return v_flex().gap(4)
    .child(h_flex().items_center().gap(6)
      .child(dot(tool.color))
      .child(div().flex_1().text_size(11.5).font_semibold().child(tool.label))
      .child(div().text_size(11.5).font_semibold().child(totalOf(tool.month))))
    .children(tool.limits.map((l) => limit(tool, l, now, t)))
    .when(Boolean(tool.needsStatusLine), (el) => el.child(div().pl(12).child(shareLimitsButton(view, t))))
    .when(Boolean(tool.error), (el) => el.child(div().pl(12).text_size(10).text_color(t.ansi1).child(tool.error)))
    .children(major.map((m) => modelRow(shortModel(m.model), dollars(m.usd), false, t)))
    .when(minor.length > 0, (el) => el.child(modelRow(othersLabel(minor), totalOf(minor), true, t)));
}

export function renderCompact(view, t) {
  const now = Date.now();
  const { report, error } = view.runner;
  const today = dayKey(new Date(now));
  const tools = (report?.tools ?? [])
    .map((tool) => ({ ...tool, month: monthByModel(report, tool.app, today) }))
    .sort((a, b) => sumUsd(b.month) - sumUsd(a.month));
  const month = MONTHS[new Date(now).getMonth()].toUpperCase();
  return v_flex().size_full().text_color(t.foreground).border_t(1).border_color(t.border)
    .child(h_flex().id("compact-head").flex_none().items_baseline().justify_between().px(12).pt(8).pb(6).cursor_pointer()
      .on_click(() => view.openDashboard())
      .child(div().text_size(10).font_medium().text_color(t.dim).child(month))
      .child(h_flex().items_baseline().gap(6)
        .child(div().text_size(13).font_semibold().child(report ? totalOf(tools.flatMap((x) => x.month)) : ""))
        .child(div().text_size(10).text_color(t.dim).child("↗"))))
    .child(v_flex().id("compact-list").flex_1().min_h(0).px(12).pb(10).gap(10).overflow_y_scrollbar()
      .when(!report && !error, (el) => el.child(div().text_size(11).text_color(t.dim).child("Loading…")))
      .children(tools.map((tool) => agent(view, tool, now, t)))
      .when(Boolean(error), (el) => el.child(div().text_size(10).text_color(t.ansi1).child(error))));
}
