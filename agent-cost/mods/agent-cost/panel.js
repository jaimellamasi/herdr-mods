// The side panel: this month's total, one card per agent with its limits and cost, and every model.

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { clock, othersLabel, shortModel, span, splitMinor, sumUsd, totalOf, usd, windowState } from "./format.js";
import { bar, dot, programIcon, shareLimitsButton } from "./ui.js";

const LOW_LEFT = 5;

const total = (models) => totalOf(models, usd);

/** The line under a window's bar: when it resets, or when it runs out first. */
function resetLine(w) {
  if (w.runsOutMs !== null) return `runs out in ${span(w.runsOutMs)}`;
  if (w.reset) return "reset";
  return `resets in ${span(w.remainingMs)}`;
}

/** One window: label and % left, a thin bar, and a dim reset line; on hover, the reset time and forecast. */
function limitWindow(tool, limit, now, t, hovered) {
  const w = windowState(limit, now);
  const low = w.left <= LOW_LEFT;
  const runsOut = w.runsOutMs !== null;
  return v_flex().gap(4)
    .child(h_flex().items_baseline().justify_between()
      .child(div().text_size(11).text_color(t.muted).child(limit.label))
      .child(div().text_size(13).font_semibold().text_color(low ? t.ansi1 : t.foreground).child(`${Math.round(w.left)}%`)))
    .child(bar(w.left, low ? t.ansi1 : tool.color, tool.color + "26"))
    .child(div().text_size(10).text_color(runsOut ? t.ansi3 : t.dim).child(resetLine(w)))
    .when(hovered && !w.reset, (el) => el.child(div().text_size(10).text_color(t.dim).child(clock(limit.resetsAt))))
    .when(hovered && w.leftAtReset !== null, (el) => el.child(div().text_size(10).text_color(t.dim).child(`~${Math.round(w.leftAtReset)}% left at reset`)));
}

function lastReported(tool, now) {
  const updated = Math.max(0, ...tool.limits.map((l) => l.updatedAt ?? 0));
  if (updated === 0) return null;
  if (now - updated < 60_000) return "limits just now";
  return `limits ${span(now - updated)} ago`;
}

/** One agent: its plan, its windows, and what it cost. */
function agentCard(view, tool, now, t) {
  const id = `col-${tool.app}`;
  const hovered = view.hovered === id;
  const icon = programIcon(view.runner.programs.get(tool.program), 14);
  const reported = lastReported(tool, now);
  const moneyRow = (label, value) => h_flex().items_baseline().justify_between()
    .child(div().text_size(11).text_color(t.dim).child(label))
    .child(div().text_size(12.5).font_semibold().child(value));
  return v_flex().id(id).flex_1().min_w(0).gap(12).p(10).rounded(10).border(1).border_color(t.border).bg(t.surface)
    .on_hover(view.hover(id))
    .child(v_flex().gap(1)
      .child(h_flex().items_center().gap(6).when(Boolean(icon), (el) => el.child(icon))
        .child(div().text_size(13).font_semibold().child(tool.label)))
      .child(div().truncate().text_size(10).text_color(t.dim).child(tool.plan ?? "")))
    .children(tool.limits.map((l) => limitWindow(tool, l, now, t, hovered)))
    .when(Boolean(tool.note), (el) => el.child(div().text_size(10).text_color(t.dim).child(tool.note)))
    .when(Boolean(tool.needsStatusLine), (el) => el.child(shareLimitsButton(view, t)))
    .when(Boolean(tool.error), (el) => el.child(div().text_size(10).text_color(t.ansi1).child(tool.error)))
    .child(div().flex_1())
    .child(v_flex().gap(3).pt(8).border_t(1).border_color(t.border)
      .child(moneyRow("Today", total(tool.today)))
      .child(moneyRow("Month", total(tool.month))))
    .when(hovered && reported !== null, (el) => el.child(div().text_size(10).text_color(t.dim).child(reported)));
}

/** Every model this month across agents, most expensive first, marked with its agent's color. */
function modelTable(tools, t) {
  const rows = [];
  const others = [];
  const othersToday = [];
  for (const tool of tools) {
    const { major, minor } = splitMinor(tool.month);
    for (const m of major) {
      const today = tool.today.find((x) => x.model === m.model);
      rows.push({ color: tool.color, name: shortModel(m.model), usd: m.usd, today: today ? usd(today.usd) : "–", month: usd(m.usd) });
    }
    others.push(...minor);
    othersToday.push(...tool.today.filter((x) => minor.some((m) => m.model === x.model)));
  }
  rows.sort((a, b) => b.usd - a.usd);

  const cell = (text, color) => div().w(58).flex_none().text_right().text_size(11).text_color(color).child(text);
  const row = (r, dim) => h_flex().items_center().gap(6)
    .child(dot(r.color))
    .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(dim ? t.dim : t.muted).child(r.name))
    .child(cell(r.today, t.dim))
    .child(cell(r.month, dim ? t.dim : t.foreground));
  const othersRow = { color: t.dim, name: othersLabel(others), today: othersToday.length ? total(othersToday) : "–", month: total(others) };

  return v_flex().gap(5).px(2)
    .child(h_flex().items_center().gap(6)
      .child(div().flex_1().text_size(11).font_medium().text_color(t.muted).child("Models"))
      .child(cell("Today", t.dim))
      .child(cell("Month", t.dim)))
    .when(rows.length === 0 && others.length === 0, (el) => el.child(div().text_size(11).text_color(t.dim).child("No usage this month.")))
    .children(rows.map((r) => row(r, false)))
    .when(others.length > 0, (el) => el.child(row(othersRow, true)));
}

/** The month's total, today's, and each agent's share of the month. */
function header(view, tools, t) {
  const all = sumUsd(tools.flatMap((x) => x.month));
  const shareOf = (tool) => (100 * sumUsd(tool.month)) / all;
  return v_flex().id("header").flex_none().px(12).pt(10).pb(12).gap(6).cursor_pointer()
    .on_click(() => view.openDashboard())
    .child(h_flex().items_center().justify_between()
      .child(div().text_size(11).font_medium().text_color(t.dim).child("This month"))
      .child(div().text_size(10).text_color(t.dim).child("Details ↗")))
    .child(h_flex().items_baseline().justify_between()
      .child(div().text_size(22).font_semibold().child(total(tools.flatMap((x) => x.month))))
      .child(div().text_size(11).text_color(t.muted).child(`${total(tools.flatMap((x) => x.today))} today`)))
    .when(all > 0, (el) => el
      .child(h_flex().w_full().h(4).gap(2)
        .children(tools.filter((x) => sumUsd(x.month) > 0).map((x) => div().h_full().rounded(2).bg(x.color).w(`${shareOf(x)}%`))))
      .child(h_flex().gap(10)
        .children(tools.map((x) => h_flex().items_center().gap(4)
          .child(dot(x.color))
          .child(div().text_size(10).text_color(t.dim).child(`${x.label} ${Math.round(shareOf(x))}%`))))));
}

export function renderPanel(view, t) {
  const now = Date.now();
  const { report, error } = view.runner;
  const tools = report?.tools ?? [];
  return v_flex().size_full().bg(t.chrome).text_color(t.foreground)
    .when(Boolean(report), (el) => el.child(header(view, tools, t)))
    .child(v_flex().id("cost-list").flex_1().min_h(0).px(10).pb(12).gap(16).overflow_y_scrollbar()
      .when(!report && !error, (el) => el.child(div().pt(10).text_size(12).text_color(t.dim).child("Loading…")))
      .when(tools.length > 0, (el) => el
        .child(h_flex().items_stretch().gap(8).children(tools.map((tool) => agentCard(view, tool, now, t))))
        .child(modelTable(tools, t))))
    .when(Boolean(error), (el) => el.child(div().flex_none().px(12).py(8).border_t(1).border_color(t.border).text_size(11).text_color(t.ansi1).child(error)));
}
