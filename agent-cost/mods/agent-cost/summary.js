// What the views show, from the helper's history rows: this month per model, and a date range's totals.

import { dayKey, daysBetween, parseDay } from "./format.js";

export const RANGES = [
  { key: "7d", label: "7 days" },
  { key: "30d", label: "30 days" },
  { key: "90d", label: "90 days" },
  { key: "month", label: "This month" },
];

export const SPEEDS = ["standard", "fast", "ultrafast", "flex"];

export function rangeStart(range, today) {
  const d = parseDay(today);
  if (range === "month") d.setDate(1);
  else d.setDate(d.getDate() - (parseInt(range, 10) - 1));
  return dayKey(d);
}

/** This month's cost per model for one tool; `usd` is null for a model with no known price. */
export function monthByModel(report, app, today) {
  const start = rangeStart("month", today);
  const byModel = new Map();
  for (const r of report.history.rows) {
    if (r.app !== app || r.day < start) continue;
    const sum = byModel.has(r.model) ? byModel.get(r.model) : 0;
    byModel.set(r.model, r.cost && sum !== null ? sum + r.cost.total : null);
  }
  return [...byModel].map(([model, usd]) => ({ model, usd }));
}

const processed = (t) => t.input + t.output + t.cacheRead + t.cacheWrite5m + t.cacheWrite1h;

/**
 * Totals for the days from `start` to `today`. A model with no known price is counted in tokens
 * and marked `priced: false`, never as $0.
 */
export function summarize(report, start, today) {
  const { rows, sessions } = report.history;
  const days = daysBetween(start, today);
  const inRange = rows.filter((r) => r.day >= start && r.day <= today);
  const tools = report.tools.map((t) => ({
    app: t.app, label: t.label, program: t.program, color: t.color,
    usd: 0, tokens: 0, priced: true,
    sessions: Object.entries(sessions[t.app] ?? {}).reduce((n, [d, c]) => (d >= start && d <= today ? n + c : n), 0),
    daily: Object.fromEntries(days.map((d) => [d, 0])),
    // The earliest day this tool has any record of, to say when a range reaches past it.
    firstDay: rows.filter((r) => r.app === t.app).reduce((m, r) => (r.day < m ? r.day : m), "9999"),
  }));
  const tool = new Map(tools.map((t) => [t.app, t]));
  const totals = { usd: 0, processed: 0, cached: 0, uncached: 0, output: 0, saved: 0, premium: 0, priced: true };
  const byType = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
  const bySpeed = Object.fromEntries(SPEEDS.map((s) => [s, 0]));
  const models = new Map();
  const byDay = new Map(days.map((d) => [d, { day: d, usd: 0, tokens: 0, apps: {} }]));

  for (const r of inRange) {
    const t = tool.get(r.app);
    if (!t) continue;
    const n = processed(r.tokens);
    const usd = r.cost?.total ?? 0;
    t.tokens += n;
    t.usd += usd;
    t.daily[r.day] += usd;
    totals.processed += n;
    totals.cached += r.tokens.cacheRead;
    totals.uncached += r.tokens.input + r.tokens.cacheWrite5m + r.tokens.cacheWrite1h;
    totals.output += r.tokens.output;
    totals.usd += usd;
    const m = models.get(r.model) ?? { model: r.model, app: r.app, color: t.color, program: t.program, usd: 0, tokens: 0, priced: true };
    m.tokens += n;
    m.usd += usd;
    models.set(r.model, m);
    const day = byDay.get(r.day);
    day.usd += usd;
    day.tokens += n;
    day.apps[r.app] = (day.apps[r.app] ?? 0) + usd;
    if (!r.cost) {
      t.priced = m.priced = totals.priced = false;
      continue;
    }
    for (const k of Object.keys(byType)) byType[k] += r.cost[k];
    bySpeed[r.speed] = (bySpeed[r.speed] ?? 0) + usd;
    totals.saved += r.cost.saved;
    totals.premium += usd - r.cost.standard;
  }

  return {
    days,
    tools,
    totals,
    byType,
    bySpeed,
    models: [...models.values()].sort((a, b) => b.usd - a.usd || b.tokens - a.tokens),
    byDay: [...byDay.values()].reverse(),
  };
}
