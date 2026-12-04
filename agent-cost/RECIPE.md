# Agent Cost

What Claude Code and Codex would cost at API list prices this month, and how much of each
subscription limit is left: a compact pane that fits a sidebar, and a full-window dashboard with 90
days of history.

![Agent Cost](preview.png)

## What you see

**Compact pane** (`mod.json` docks it right, 260px; it also fits the bottom of the default
sidebar at about 290px tall): a 1px top border; the month name in caps (10px, dim) and the
all-tools month total with "↗" (13px semibold); per tool, sorted by month cost: a 6px dot, name and
month total (11.5px semibold); each limit on its own line, `Session ━━━━ 78% left · resets 9m`
(name, a 3px bar filling the rest of the line, then the text, 10px); its models in whole dollars
("$394", "<$1", 10.5px), with models under $1 on one dim row ("2 others", or the model's name when
it's alone).

**Dashboard** (dialog overlay, 85% × 88%): range picker (7 days, 30 days, 90 days, This month);
total cost (34px) with sessions; per tool cost, share, sessions and tokens; a daily cost chart per
tool (filled lines over gridlines); token totals (processed, cached, uncached, output, cache
savings); cost by token type and by speed with the Fast premium; a breakdown by model or by day.

Colors: Claude `#e3a68c`, Codex `#7fa7e6` (from the helper); bar tracks are the tool color at
`26` alpha; red is the theme's `ansi1`, amber `ansi3`; the rest is theme colors (`surface`,
`raised`, `border`, `dim`, `muted`, `foreground`).

## How it behaves

- Cost updates about 300ms after any agent log changes (at most every 1.5s), with a 5-minute
  backstop; countdowns redraw every minute.
- A limit turns amber with "out in 2h" when the pace since the window started would empty it
  before the reset. Under 5% left it turns red. A window whose reset time has passed shows 100%.
- Until Claude Code's status line is set up to share its limits, Claude's row shows a **Show
  Claude's limits** button (Claude Code passes its limits only to its status line command).
  Clicking it wraps the status line command (once, with a backup); the limits appear after Claude
  Code's next reply.
- No hover-only information. Clicking the compact pane's header opens the dashboard; so does
  `mod.open agent-cost`. Hovering the dashboard's chart shows that day's cost per tool.
- A `+` after a total means some model has no known price, so the total is a lower bound; a model
  with no price shows `$ —`, never a guess.

## Built from

- `mods/agent-cost/main.js`: one `View`; `props().overlay` → dashboard, else the compact pane.
  Views in `compact.js` and `dashboard.js`; shared drawing in `ui.js`; pure formatting and grouping
  in `format.js` and `summary.js`.
- `runner.js`: runs `node <appHome>/mods/agent-cost/helper/cli.js` with `exec`, parses its JSON,
  then `watchFolder` on the folders the helper reports. The button runs
  `node helper/install-statusline.js` the same way. `knownAgents()` gives program icons.
- `helper/` (plain JavaScript, Node 22.15+, no dependencies): `claude.js` and `codex.js` read
  Claude Code's `~/.claude/projects/**/*.jsonl` and Codex's `~/.codex/sessions/**` logs
  (including Codex's `.jsonl.zst` archives) from where the last run stopped; `pricing.js` prices
  tokens with LiteLLM's price list (downloaded at most daily, overridden by `prices.json` in the
  mod folder); `cli.js` keeps daily totals in `~/Library/Caches/herdr-cost/state.json` and prints
  one JSON report: per tool its limits, the folders to watch, and 90 days of daily rows by tool,
  model and speed with their cost. The compact pane takes this month's cost per model from those
  rows too.
- Claude's limits come from the JSON Claude Code passes its status line command; the wrapped command
  also saves it to `~/Library/Caches/herdr-cost/claude-statusline.json`. Codex's come from
  `rate_limits` in its logs.
- Herdr API: `exec`, `watchFolder`, `appHome`, `knownAgents`, `openOverlay`, `closeOverlay`,
  `props`, `theme`, `checking`.
- No `keys.json`: the mod binds no keys.

## Watch out

- The mod runs a program (`node`) and reads files outside its folder: the agent logs. The button
  writes `~/.claude/settings.json` (backup in `settings.json.herdr-cost.bak`). The helper downloads LiteLLM's public price list from GitHub.
- The folder name `agent-cost` is in `runner.js` (`MOD`): rename it there too if the folder is
  renamed.
- Every copy (the pane and an open dashboard) runs the helper on its own. Runs need no lock: each
  reads the state, adds what the logs gained, and writes it back in one rename, so overlapping
  runs never count a request twice.
- `herdr-app check` writes `gpui-kit.d.ts` and `jsconfig.json` into the mod folder; they are for
  editors only.
- Install by copying, not symlinking: Herdr doesn't draw a symlinked mod's icons.
- To put the pane at the bottom of the default sidebar instead of docked right: copy the default
  layout (`layout.clone {"name":"main","as":"main-cost"}`) and add a block with
  `{ "content": { "mod": "agent-cost" }, "size": { "px": 290 } }` just before `sidebar-footer`.
- Claude Code deletes transcripts after 30 days by default; history before the helper's first run
  can't be recovered.
- macOS paths (`~/Library/Caches`); not tested on Linux or Windows.

## Done when

- `herdr-app check ~/.config/herdr-app/mods/agent-cost` passes.
- The compact pane shows each tool with its limits, one per line, and models whose totals match
  `node ~/.config/herdr-app/mods/agent-cost/helper/cli.js --pretty`.
- Without the status line set up, Claude's row shows the button; after a click and one Claude Code
  reply, it shows Session and Weekly.
- Clicking the header opens the dashboard; switching ranges changes the totals and the chart.
