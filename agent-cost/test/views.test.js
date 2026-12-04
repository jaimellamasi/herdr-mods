import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { brief, compact, daysBetween, dollars, leftLine, money, othersLabel, shortDay, splitMinor, totalOf, windowState } from "../mods/agent-cost/format.js";
import { monthByModel, rangeStart, summarize } from "../mods/agent-cost/summary.js";

const MINUTE = 60_000;
const WEEK = 7 * 24 * 60 * MINUTE;

describe("limit window", () => {
  const now = Date.parse("2026-11-19T12:00:00Z");

  it("says when the pace so far empties it before the reset", () => {
    const w = windowState({ usedPct: 70, resetsAt: now + WEEK / 2, windowMs: WEEK }, now);

    assert.deepEqual([w.left, Math.round(w.runsOutMs / (60 * MINUTE))], [30, 36]);
  });

  it("says nothing about running out at a slow pace", () => {
    assert.equal(windowState({ usedPct: 10, resetsAt: now + WEEK / 2, windowMs: WEEK }, now).runsOutMs, null);
  });

  it("starts over once its reset time has passed", () => {
    const w = windowState({ usedPct: 90, resetsAt: now - 1000, windowMs: WEEK }, now);

    assert.deepEqual([w.reset, w.left, w.runsOutMs], [true, 100, null]);
  });

  it("is written as % left, then when it resets or runs out", () => {
    assert.equal(leftLine({ left: 78.4, reset: false, remainingMs: 9 * MINUTE, runsOutMs: null }), "78% left · resets 9m");
    assert.equal(leftLine({ left: 12, reset: false, remainingMs: 600 * MINUTE, runsOutMs: 120 * MINUTE }), "12% left · out in 2h");
    assert.equal(leftLine({ left: 100, reset: true, remainingMs: 300 * MINUTE, runsOutMs: null }), "100% left");
  });

  it("gives times in one rounded unit, to fit beside the bar", () => {
    assert.deepEqual([brief(0), brief(45 * MINUTE), brief(150 * MINUTE), brief(6.6 * 24 * 60 * MINUTE), brief(-5)], ["0m", "45m", "3h", "7d", "0m"]);
  });
});

describe("money in the compact pane", () => {
  it("is whole dollars with separators, and <$1 for cents", () => {
    assert.deepEqual([dollars(547.2), dollars(1234.5), dollars(0.49), dollars(0.5), dollars(0), dollars(null)], ["$547", "$1,235", "<$1", "$1", "$0", "$ —"]);
  });

  it("adds + to a total when a model has no known price", () => {
    assert.equal(totalOf([{ usd: 10 }, { usd: 2.5 }]), "$13");
    assert.equal(totalOf([{ usd: 10 }, { usd: null }]), "$10+");
    assert.equal(totalOf([]), "$0");
  });

  it("gives models of $1 or more their own row, most expensive first", () => {
    const { major, minor } = splitMinor([{ model: "a", usd: 5 }, { model: "b", usd: 0.2 }, { model: "c", usd: 90 }, { model: "d", usd: null }, { model: "e", usd: 1 }]);

    assert.deepEqual(major.map((m) => m.model), ["c", "a", "e"]);
    assert.deepEqual(minor.map((m) => m.model), ["b", "d"]);
  });

  it("names the shared row by its count, or by the model when it's alone", () => {
    assert.equal(othersLabel([{ model: "a" }, { model: "b" }]), "2 others");
    assert.equal(othersLabel([{ model: "claude-haiku-5-5" }]), "haiku-5-5");
  });
});

describe("dashboard formatting", () => {
  it("shows cents and separators", () => {
    assert.deepEqual([money(5902.421), money(0), money(-3.5), money(null)], ["$5,902.42", "$0.00", "-$3.50", "$ —"]);
  });

  it("shortens token counts to three significant digits", () => {
    assert.deepEqual([compact(940), compact(2_014_000_000), compact(864_000_000), compact(11_520_000_000), compact(1.5e12)], ["940", "2.01B", "864M", "11.5B", "1.50T"]);
  });

  it("lists every day of a range, across a month end", () => {
    assert.deepEqual(daysBetween("2026-11-29", "2026-12-02"), ["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"]);
  });

  it("writes days as month and day", () => {
    assert.equal(shortDay("2026-11-03"), "Nov 3");
  });

  it("starts a range that many days back, or on the 1st for this month", () => {
    assert.equal(rangeStart("7d", "2026-11-27"), "2026-11-21");
    assert.equal(rangeStart("month", "2026-11-27"), "2026-11-01");
  });
});

const tokens = (n) => ({ input: n, output: n, cacheRead: n, cacheWrite5m: 0, cacheWrite1h: 0 });
const cost = (total, standard = total) => ({ input: total / 2, output: total / 2, cacheRead: 0, cacheWrite: 0, total, saved: 1, standard });
const row = (overrides) => ({ day: "2026-11-27", app: "a", model: "m1", speed: "standard", tokens: tokens(10), cost: cost(4), ...overrides });

const REPORT = {
  tools: [{ app: "a", label: "A", program: "a", color: "#111111" }, { app: "b", label: "B", program: "b", color: "#222222" }],
  history: {
    rows: [
      row({ day: "2026-11-20" }),
      row({ speed: "fast", cost: cost(6, 3) }),
      row({ app: "b", model: "m2", tokens: tokens(5), cost: null }),
      row({ day: "2026-10-01", app: "b", model: "m2", tokens: tokens(99), cost: cost(99) }),
    ],
    sessions: { a: { "2026-11-27": 2, "2026-10-01": 5 }, b: { "2026-11-27": 1 } },
  },
};

describe("dashboard summary", () => {
  const s = summarize(REPORT, "2026-11-01", "2026-11-27");

  it("covers every day of the range", () => {
    assert.equal(s.days.length, 27);
  });

  it("totals each tool's cost and sessions within the range", () => {
    assert.deepEqual(s.tools.map((x) => [x.usd, x.sessions, x.priced]), [[10, 2, true], [0, 1, false]]);
  });

  it("splits cost by speed and reports the Fast premium and cache savings", () => {
    assert.deepEqual([s.bySpeed.standard, s.bySpeed.fast], [4, 6]);
    assert.deepEqual([s.totals.premium, s.totals.saved], [3, 2]);
  });

  it("marks totals with an unpriced model as a lower bound, never as $0", () => {
    assert.deepEqual([s.totals.usd, s.totals.priced], [10, false]);
    assert.deepEqual(s.models.map((m) => [m.model, m.priced]), [["m1", true], ["m2", false]]);
  });
});

describe("compact pane month", () => {
  it("sums this month's cost per model from the history rows", () => {
    assert.deepEqual(monthByModel(REPORT, "a", "2026-11-27"), [{ model: "m1", usd: 10 }]);
  });

  it("leaves a model unpriced when any of its rows is", () => {
    assert.deepEqual(monthByModel(REPORT, "b", "2026-11-27"), [{ model: "m2", usd: null }]);
  });
});
