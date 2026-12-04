// The full-window cost dashboard: totals, a daily chart, cost by token type and speed, and a
// breakdown by model or day, for a chosen range. Opened from the compact pane's header.

import { Background, PathBuilder, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { closeOverlay, props } from "herdr";
import { compact, dayKey, money, shortDay } from "./format.js";
import { RANGES, SPEEDS, rangeStart, summarize } from "./summary.js";
import { programIcon, segmented } from "./ui.js";

const CHART_H = 200;
const SPEED_LABEL = { standard: "Standard", fast: "Fast", ultrafast: "Ultrafast", flex: "Flex" };
const pct = (part, whole) => (whole > 0 ? (100 * part) / whole : 0);
const share = (part, whole) => `${pct(part, whole).toFixed(1)}%`;
// A total missing an unpriced model is a lower bound.
const atLeast = (usd, priced) => `${money(usd)}${priced ? "" : "+"}`;

/** A rounded step (1, 2 or 5 × 10^n) that splits `max` into about three gridlines. */
function niceStep(max) {
  const raw = max / 3;
  const mag = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw);
}

/** A line per tool, filled down to zero, over gridlines; hovering a day shows its costs. */
function chart(view, s, t) {
  const n = s.days.length;
  const peak = Math.max(0, ...s.tools.flatMap((x) => Object.values(x.daily)));
  const step = peak > 0 ? niceStep(peak) : 1;
  const top = Math.max(step, Math.ceil(peak / step) * step);
  const x = (i) => (n === 1 ? 50 : (100 * i) / (n - 1));
  const y = (v) => 100 - (100 * v) / top;
  const ticks = [];
  for (let v = 0; v <= top + step / 2; v += step) ticks.push(v);
  const hover = view.hoverDay !== null && view.hoverDay < n ? view.hoverDay : null;

  const layers = s.tools.filter((tool) => tool.usd > 0).flatMap((tool) => {
    const points = s.days.map((d, i) => [`${x(i)}%`, `${y(tool.daily[d])}%`]);
    const area = PathBuilder.fill().add_polygon([...points, [`${x(n - 1)}%`, "100%"], [`${x(0)}%`, "100%"]], true).build();
    const line = PathBuilder.stroke(1.75).add_polygon(points, false).build();
    return [
      window.paint_path(area, Background.solid(`${tool.color}33`)).absolute().top(0).left(0).size_full(),
      window.paint_path(line, Background.solid(tool.color)).absolute().top(0).left(0).size_full(),
    ];
  });

  const tip = hover === null ? null : v_flex().absolute().top(0).gap(2).px(8).py(6).rounded(6).border(1).border_color(t.border).bg(t.raised)
    .map((el) => (x(hover) > 60 ? el.right(`${100 - x(hover) + 1}%`) : el.left(`${x(hover) + 1}%`)))
    .child(div().text_size(11).text_color(t.muted).child(shortDay(s.days[hover])))
    .children(s.tools.map((tool) => h_flex().items_center().gap(6).text_size(12)
      .child(div().w(7).h(7).rounded(4).bg(tool.color))
      .child(div().text_color(t.muted).child(tool.label))
      .child(div().font_semibold().child(money(tool.daily[s.days[hover]])))));

  const plot = div().relative().flex_1().h(CHART_H)
    .children(ticks.map((v) => div().absolute().left(0).w_full().h(1).bg(t.border).top(`${y(v)}%`)))
    .children(layers)
    .when(hover !== null, (el) => el.child(div().absolute().top(0).h_full().w(1).bg(t.muted).left(`${x(hover)}%`)))
    .when(Boolean(tip), (el) => el.child(tip))
    .child(div().id("chart-hover").absolute().top(0).left(0).size_full()
      .on_mouse_move((e, cx) => {
        const i = Math.round((e.local_position.x / Math.max(1, e.bounds.width)) * (n - 1));
        if (i !== view.hoverDay) {
          view.hoverDay = Math.max(0, Math.min(n - 1, i));
          cx.notify();
        }
      })
      .on_hover((on, cx) => {
        if (!on) {
          view.hoverDay = null;
          cx.notify();
        }
      }));

  const axis = div().relative().w(64).flex_none().h(CHART_H)
    .children(ticks.map((v) => div().absolute().right(8).mt(-7).text_size(10.5).text_color(t.dim).top(`${y(v)}%`).child(v ? money(v).replace(/\.00$/, "") : "0")));
  const labels = [0, Math.floor((n - 1) / 2), n - 1].filter((i, k, a) => a.indexOf(i) === k);

  return v_flex().flex_1().min_w(0).gap(6)
    .child(div().text_size(13).font_semibold().child("Daily cost"))
    .child(h_flex().pt(8).child(axis).child(plot))
    .child(h_flex().pl(64).justify_between().text_size(10.5).text_color(t.dim)
      .children(labels.map((i) => div().child(shortDay(s.days[i]).toUpperCase()))));
}

/** A bar split into parts, with a legend of each part's cost. */
function split(title, parts, t, extra) {
  const total = parts.reduce((a, p) => a + p.usd, 0);
  const shown = parts.filter((p) => p.usd > 0);
  return v_flex().flex_1().min_w(0).gap(10)
    .child(h_flex().items_baseline().justify_between()
      .child(div().text_size(13).font_semibold().child(title))
      .when(Boolean(extra), (el) => el.child(extra)))
    .child(h_flex().w_full().h(8).gap(3)
      .children(shown.map((p) => div().h_full().rounded(3).bg(p.color).flex_grow(Math.max(0.5, pct(p.usd, total))).flex_shrink(1))))
    .child(h_flex().flex_wrap().gap(14)
      .children(shown.map((p) => h_flex().items_center().gap(6).text_size(12)
        .child(div().w(8).h(8).rounded(2).bg(p.color))
        .child(div().text_color(t.muted).child(p.label))
        .child(div().child(money(p.usd))))));
}

function stat(label, value, t) {
  return v_flex().flex_1().min_w(0).gap(4)
    .child(div().text_size(11.5).text_color(t.dim).child(label))
    .child(div().text_size(18).font_semibold().child(value));
}

function tableParts(t) {
  return {
    cell: (text, w = 90, color = t.foreground) => div().w(w).flex_none().text_right().text_size(12).text_color(color).child(text),
    head: (cells) => h_flex().items_center().gap(8).py(6).border_b(1).border_color(t.border).text_size(11).text_color(t.dim).children(cells),
    line: (cells) => h_flex().items_center().gap(8).py(7).border_b(1).border_color(t.border).children(cells),
  };
}

function dayTable(s, t) {
  const { cell, head, line } = tableParts(t);
  return v_flex()
    .child(head([div().flex_1().child("Day"), ...s.tools.map((x) => cell(x.label, 90, t.dim)), cell("Total", 90, t.dim), cell("Tokens", 70, t.dim)]))
    .children(s.byDay.filter((d) => d.tokens > 0).map((d) => line([
      div().flex_1().text_size(12).child(shortDay(d.day)),
      ...s.tools.map((x) => cell(d.apps[x.app] ? money(d.apps[x.app]) : "–", 90, t.muted)),
      cell(money(d.usd)),
      cell(compact(d.tokens), 70, t.muted),
    ])));
}

function modelTable(view, s, t) {
  const { cell, head, line } = tableParts(t);
  const top = s.models[0]?.usd || 1;
  return v_flex()
    .child(head([div().w(20).child("#"), div().flex_1().child("Model"), cell("Cost", 90, t.dim), cell("Share", 60, t.dim), cell("Tokens", 70, t.dim)]))
    .children(s.models.map((m, i) => {
      const icon = programIcon(view.runner.programs.get(m.program), 13);
      return line([
        div().w(20).text_size(11.5).text_color(t.dim).child(String(i + 1)),
        v_flex().flex_1().min_w(0).gap(4)
          .child(h_flex().items_center().gap(6).when(Boolean(icon), (el) => el.child(icon)).child(div().text_size(12.5).child(m.model)))
          .child(div().h(2).rounded(1).bg(m.color).w(`${Math.max(1, pct(m.usd, top) * 0.6)}%`)),
        cell(m.priced ? money(m.usd) : "no price", 90, m.priced ? t.foreground : t.dim),
        cell(m.priced ? share(m.usd, s.totals.usd) : "–", 60, t.muted),
        cell(compact(m.tokens), 70, t.muted),
      ]);
    }));
}

function breakdown(view, s, t) {
  const table = view.breakdown === "day" ? dayTable(s, t) : modelTable(view, s, t);
  return v_flex().gap(8)
    .child(h_flex().items_center().justify_between()
      .child(div().text_size(13).font_semibold().child("Breakdown"))
      .child(segmented("tab", [{ key: "model", label: "Model" }, { key: "day", label: "Day" }], view.breakdown, (key) => {
        view.breakdown = key;
      }, t)))
    .child(table);
}

export function renderDashboard(view, t) {
  const report = view.runner.report;
  const head = h_flex().flex_none().items_center().justify_between().px(24).py(14).border_b(1).border_color(t.border)
    .child(div().text_size(14).font_semibold().child("Usage and cost"))
    .child(h_flex().items_center().gap(12)
      .child(segmented("range", RANGES, view.range, (key) => {
        view.range = key;
        view.hoverDay = null;
      }, t))
      .child(div().id("close").px(6).text_size(16).text_color(t.dim).cursor_pointer()
        .on_click(() => closeOverlay(props().overlay)).child("×")));

  const root = v_flex().size_full().bg(t.chrome).text_color(t.foreground).child(head);
  if (!report?.history) {
    return root.child(div().p(24).text_size(12).text_color(view.runner.error ? t.ansi1 : t.dim)
      .child(view.runner.error ?? "Reading logs… The first run after an update reads up to 90 days, which takes a few seconds."));
  }

  const today = dayKey(new Date());
  const start = rangeStart(view.range, today);
  const s = summarize(report, start, today);
  const sessions = s.tools.reduce((n, x) => n + x.sessions, 0);
  const late = s.tools.filter((x) => x.firstDay > start && x.firstDay !== "9999");

  const tools = v_flex().gap(14).children(s.tools.map((x) => {
    const icon = programIcon(view.runner.programs.get(x.program), 15);
    return v_flex().gap(3)
      .child(h_flex().items_center().gap(7)
        .child(div().w(8).h(8).rounded(4).bg(x.color))
        .when(Boolean(icon), (el) => el.child(icon))
        .child(div().text_size(14).child(x.label))
        .child(div().text_size(11.5).text_color(t.dim).child(`${x.sessions.toLocaleString()} sessions`))
        .child(div().flex_1())
        .child(div().text_size(14).font_semibold().child(atLeast(x.usd, x.priced))))
      .child(div().pl(15).text_size(11.5).text_color(t.dim).child(`${share(x.usd, s.totals.usd)} of cost · ${compact(x.tokens)} tokens`));
  }));

  const gray = (a) => t.foreground + a;
  return root.child(v_flex().id("dashboard").flex_1().min_h(0).px(24).py(20).gap(28).overflow_y_scrollbar()
    .child(h_flex().items_start().gap(36)
      .child(v_flex().w(320).flex_none().gap(18)
        .child(v_flex().gap(4)
          .child(div().text_size(34).font_semibold().child(atLeast(s.totals.usd, s.totals.priced)))
          .child(div().id("estimate").text_size(12).text_color(t.dim)
            .tooltip("Tokens from your local Claude Code and Codex logs, priced at the public API list prices (LiteLLM's table). Your subscription doesn't bill this; it's what the same usage would cost on the API.")
            .child(`${sessions.toLocaleString()} sessions · API estimate ⓘ`)))
        .child(tools)
        .when(late.length > 0, (el) => el.child(div().text_size(11).text_color(t.dim)
          .child(`Logs start ${late.map((x) => `${shortDay(x.firstDay)} for ${x.label}`).join(", ")}: the tool deleted older ones.`))))
      .child(chart(view, s, t)))
    .child(v_flex().gap(14)
      .child(div().text_size(13).font_semibold().child("Totals"))
      .child(h_flex().gap(16)
        .child(stat("Processed tokens", compact(s.totals.processed), t))
        .child(stat("Cached input", compact(s.totals.cached), t))
        .child(stat("Uncached input", compact(s.totals.uncached), t))
        .child(stat("Output", compact(s.totals.output), t))
        .child(stat("Cache savings", money(s.totals.saved), t))))
    .child(h_flex().items_start().gap(40)
      .child(split("Cost by type", [
        { label: "Input", usd: s.byType.input, color: gray("99") },
        { label: "Cache read", usd: s.byType.cacheRead, color: gray("55") },
        { label: "Cache write", usd: s.byType.cacheWrite, color: gray("cc") },
        { label: "Output", usd: s.byType.output, color: t.foreground },
      ], t))
      .child(split("Cost by speed",
        SPEEDS.map((k, i) => ({ label: SPEED_LABEL[k], usd: s.bySpeed[k] ?? 0, color: gray(["55", "aa", "ff", "33"][i]) })),
        t,
        s.totals.premium > 0.005 ? h_flex().gap(5).text_size(12).child(div().text_color(t.dim).child("Premium")).child(div().child(money(s.totals.premium))) : null)))
    .child(breakdown(view, s, t)));
}
