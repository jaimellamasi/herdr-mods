const thousands = (digits) => digits.replace(/\B(?=(\d{3})+$)/g, ",");

/** "$754.67" under $1,000, "$1,235" above. */
export function usd(n) {
  if (n === null || n === undefined) return "$ —";
  if (n > 0 && n < 0.01) return "<$0.01";
  if (n >= 1000) return `$${thousands(String(Math.round(n)))}`;
  return `$${n.toFixed(2)}`;
}

/** Whole dollars: "$1,234", "$7", "<$1". */
export function dollars(n) {
  if (n === null || n === undefined) return "$ —";
  if (n > 0 && n < 0.5) return "<$1";
  return `$${thousands(String(Math.round(n)))}`;
}

export const sumUsd = (models) => models.reduce((total, m) => total + (m.usd ?? 0), 0);

/** A sum of models' cost, with "+" when a model has no known price, so the sum is a lower bound. */
export function totalOf(models, format) {
  const unpriced = models.some((m) => m.usd === null);
  return format(sumUsd(models)) + (unpriced ? "+" : "");
}

// Models under this much this month share one "others" row.
const MINOR_USD = 1;

/** Models worth their own row, most expensive first, and the rest, which share one row. */
export function splitMinor(models) {
  const isMinor = (m) => m.usd === null || m.usd < MINOR_USD;
  return {
    major: models.filter((m) => !isMinor(m)).sort((a, b) => b.usd - a.usd),
    minor: models.filter(isMinor),
  };
}

/** The name of the shared row: the model itself when it's alone. */
export const othersLabel = (minor) => (minor.length === 1 ? shortModel(minor[0].model) : `${minor.length} others`);

export const shortModel = (m) => (m ?? "").replace(/^claude-/, "");


/** "6d 20h", "2h 5m", "4m". */
export function span(ms) {
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

/** Only the largest unit, rounded: "45m", "3h", "4d". */
export function brief(ms) {
  const minutes = Math.max(0, Math.round(ms / 60000));
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)}h`;
  return `${Math.round(minutes / (24 * 60))}d`;
}

// Built by hand: the mod runtime's Intl ignores time-format options.
export function clock(ms) {
  const d = new Date(ms);
  const time = `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")} ${d.getHours() < 12 ? "AM" : "PM"}`;
  const days = Math.round((new Date(ms).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86400000);
  if (days === 0) return time;
  if (days === 1) return `tomorrow ${time}`;
  return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()]} ${time}`;
}

/** "78% left · resets 9m", or "· out in 2h" when the pace empties it before the reset. */
export function leftLine(w) {
  const left = `${Math.round(w.left)}% left`;
  if (w.runsOutMs !== null) return `${left} · out in ${brief(w.runsOutMs)}`;
  if (w.reset) return left;
  return `${left} · resets ${brief(w.remainingMs)}`;
}

/**
 * A limit as the panel shows it, with where the current pace leads: `runsOutMs` when it
 * empties before the reset, else `leftAtReset`. A window whose reset time has passed has
 * started over, so its old percentage no longer applies.
 */
export function windowState(limit, now) {
  const reset = limit.resetsAt <= now;
  const left = reset ? 100 : Math.max(0, Math.min(100, 100 - limit.usedPct));
  const remainingMs = reset ? limit.windowMs : limit.resetsAt - now;
  const elapsedMs = limit.windowMs - remainingMs;
  const state = { reset, left, remainingMs, runsOutMs: null, leftAtReset: null };
  // Early in a window a few requests would extrapolate to nonsense.
  if (reset || left === 100 || elapsedMs < limit.windowMs * 0.05) return state;
  const perMs = (100 - left) / elapsedMs;
  if (left / perMs < remainingMs) state.runsOutMs = left / perMs;
  else state.leftAtReset = left - perMs * remainingMs;
  return state;
}

/** "$5,902.42": cents and separators, for the dashboard's larger figures. */
export function money(n) {
  if (n === null || n === undefined) return "$ —";
  const [whole, cents] = Math.abs(n).toFixed(2).split(".");
  return `${n < 0 ? "-" : ""}$${thousands(whole)}.${cents}`;
}

/** "11.5B", "864M", "2.01B", "940": three significant digits. */
export function compact(n) {
  for (const [size, unit] of [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "K"]]) {
    if (n >= size) {
      const v = n / size;
      return `${v >= 100 ? Math.round(v) : v.toFixed(v >= 10 ? 1 : 2)}${unit}`;
    }
  }
  return String(Math.round(n));
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Local days as "YYYY-MM-DD", the helper's keys, which sort as dates. */
export function dayKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function parseDay(key) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** Every day from `from` to `to`, both included. */
export function daysBetween(from, to) {
  const out = [];
  for (const d = parseDay(from); dayKey(d) <= to; d.setDate(d.getDate() + 1)) out.push(dayKey(d));
  return out;
}

/** "Nov 13". */
export const shortDay = (key) => {
  const d = parseDay(key);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
};
