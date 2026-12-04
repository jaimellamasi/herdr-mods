# Cost

What Claude Code and Codex would cost at API list prices this month, and how much of each
subscription limit is left, in three views of one mod: a narrow side panel, a compact pane for a
layout's sidebar, and a full-window dashboard with 90 days of history.

![Cost](preview.png)

## What you see

**Side panel** (`mod.json` places it right, 240px):
- Header: "This month" and "Details ↗"; the month's total across tools (22px semibold) with
  today's total beside it; a 4px bar split by each tool's share of the month, in tool colors, with
  a legend ("Claude 86%").
- One card per tool, side by side (surface background, 1px border, 10px radius): program icon and
  name, plan ("Team · Max 5x"), then each limit window: label and **% left**, a 4px bar in the
  tool's color, and "resets in 3h 8m". At the bottom, Today and Month cost.
- Models: every model this month across tools, most expensive first, a 6px dot in its tool's
  color, Today and Month columns. Models under $1 (or with no price) share one dim row ("2 others",
  or the model's name when it's alone).

**Compact pane** (a block with `props.compact`, about 290px tall in a 268px sidebar): a 1px top
border; the month name in caps (10px, dim) and the all-tools month total with "↗"; per tool, sorted
by month cost: a dot, name and month total; its limits,
one line per limit, `Session ━━━━ 78% left · resets 9m` (name, a 3px bar filling the rest of
the line, then the text); its models in whole dollars ("$394", "<$1").

**Dashboard** (dialog overlay, 85% × 88%): range picker (7 days, 30 days, 90 days, This month);
total cost (34px) with sessions; per tool cost, share, sessions and tokens; a daily cost chart per
tool (filled lines over gridlines); token totals (processed, cached, uncached, output, cache
savings); cost by token type and by speed with the Fast premium; a breakdown by model or by day.

Colors: Claude `#d97757`, Codex `#9b9b9b` (from the helper); bar tracks are the tool color at
`26` alpha; red is the theme's `ansi1`, amber `ansi3`.

## How it behaves

- Cost updates about 300ms after any agent log changes (at most every 1.5s), with a 5-minute
  backstop; countdowns redraw every minute.
- A limit turns amber when the pace since the window started would empty it before the reset: the
  side panel says "runs out in 2h", the compact pane "out in 2h". Under 5% left it turns red. A window
  whose reset time has passed shows 100%.
- Side panel: hovering a card adds each window's reset clock time, the % you'd have left at reset,
  and when the limits were last reported.
- Clicking the side panel's header or the compact pane's header opens the dashboard; so does
  `mod.open cost`. Hovering the chart shows that day's cost per tool.
- A `+` after a total means some model has no known price, so the total is a lower bound; a model
  with no price shows `$ —`, never a guess.

## Built from

- `mod/main.js`: one `View`; `props().overlay` → dashboard, `props().compact` → compact pane,
  else the side panel. Views in `panel.js`, `compact.js`, `dashboard.js`; shared drawing in
  `ui.js`; pure formatting and grouping in `format.js` and `summary.js` (tested with `node --test`).
- `mod/runner.js`: reads `config.json` (written by `setup.sh`: the helper path and the `node`
  binary), runs the helper with `exec`, then `watchFolder` on the folders the helper reports.
  `knownAgents()` gives program icons.
- `helper/` (Node 22.18+, TypeScript run directly): adapters read Claude Code's
  `~/.claude/projects/**/*.jsonl` and Codex's `~/.codex/sessions/**` logs incrementally, price
  tokens with LiteLLM's price list (downloaded at most daily, overridden by `prices.json`), keep
  daily totals in `~/Library/Caches/herdr-cost/state.json`, and print JSON. `--history` adds the
  90-day rows for the dashboard.
- Claude's limits come from the JSON Claude Code passes its status line command: `setup.sh` wraps
  the user's status line so it also saves that JSON. Codex's come from `rate_limits` in its logs.
- Herdr API: `exec`, `watchFolder`, `readTextFile`, `appHome`, `knownAgents`, `openOverlay`,
  `closeOverlay`, `props`, `theme`, `checking`.

## Watch out

- The mod runs a program (`node`) and reads files outside its folder (agent logs, `~/.claude.json`
  for the plan). With `{ "claudeUsageApi": true }` in `~/.config/herdr-app/cost.json` it also reads
  Claude Code's sign-in from the macOS Keychain and calls Anthropic's undocumented usage endpoint.
- Install by copying, not symlinking: Herdr doesn't draw a symlinked mod's icons.
- The mod runtime's `Intl` ignores time-format options; clock times are formatted by hand.
- Claude Code deletes transcripts after 30 days by default; history before the helper's first run
  can't be recovered.
- macOS paths (`~/Library/Caches`); not tested on Linux or Windows.

## Done when

- `node --test helper/test/` passes.
- `herdr-app check ~/.config/herdr-app/mods/cost` passes.
- The side panel shows a card per tool with % left and a reset line, and a Models list whose totals
  match `node helper/run.mjs --pretty`.
- A layout block with `props.compact` shows the compact pane with whole-dollar amounts.
- Clicking either header opens the dashboard; switching ranges changes the totals and the chart.
