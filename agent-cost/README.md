# Agent Cost

![Agent Cost](preview.png)

What your coding agents would cost at API prices, and how much of your subscription limits is
left, for Claude Code and Codex in the [Herdr](https://herdr.dev) desktop app. Cost comes from
every log on this computer, priced per token kind (cache reads and writes, long context, Fast),
with 90 days of history in a dashboard.

## Side panel

A narrow right-hand panel:

- **This month at the top**: the all-tools total at API prices, today's, and each tool's share of
  the month as a split bar.
- **One card per agent tool** (Codex, Claude Code), side by side: its plan, then each limit window
  (Claude: 5-hour session and weekly; Codex: what it reports, weekly on your plan) as **% left**
  with a thin bar and "resets in 3h 8m", or in amber "runs out in 2h" when the pace so far won't
  last to the reset. Hover a card for the reset times, the % you'd have left at reset, and when
  the limits were last reported. Below them, the tool's cost today and this month.
- **Models**: every model this month, most expensive first, with a dot in its tool's colour and
  its cost today and this month. Models under $1 share one "others" row.

**Compact pane**: the same mod as a small block, for a layout's sidebar. It shows this month's
cost per agent and per model in whole dollars, and each limit on its own line, like
"Session 78% left · resets 9m" (amber "out in 2h" when the pace runs it out first). Add it to a layout as a block with
`"content": { "mod": "agent-cost", "props": { "compact": true } }`. To put it at the bottom of the
default layout's sidebar, duplicate the default (`herdr-app do layout.clone '{"name":"main","as":"main-cost"}'`)
and add the block to the `sidebar` column, just before `sidebar-footer`, with `"size": { "px": 290 }`.

**Dashboard**: click the panel's header ("Details ↗"), or run `mod.open agent-cost` from the command
palette, for a full-window view of the last 7, 30 or 90 days or this month: the total and each
tool's cost, sessions and tokens; a daily cost chart per tool (hover a day); processed, cached
and uncached input, output and what caching saved; cost by token type and by speed (standard,
Fast, …, with the premium Fast cost over standard); and a breakdown by model or by day. The helper
keeps each day's totals for 90 days, so history survives the tools deleting their logs (Claude
Code does after 30 days by default), but it can't recover logs deleted before it first ran.

Cost is tokens × list price, from every log on this computer (not only Herdr's agents): what the
same usage would cost on the API, not what your plan bills. A `+` means some model has no known
price (add one to `prices.json`).

### Install

Paste this to your coding agent (it reads the files first and tells you what the mod touches):

```
Read ~/.config/herdr-app/AGENTS.md, then add this mod: herdr.dev/mods/jaimellamasi/agent-cost
```

Or copy it yourself:

```sh
git clone https://github.com/jaimellamasi/herdr-mods.git
cp -R herdr-mods/agent-cost/mods/agent-cost ~/.config/herdr-app/mods/
```

Needs Node 22.18+ on your PATH (it runs the TypeScript helper directly). There is nothing else to
set up: Herdr docks the side panel on the right the first time it sees the folder. To update, copy
the folder again.

**Claude's limits**: Claude Code passes them only to its status line command, so until that is set
up, Claude's card shows a **Show Claude's limits** button. Clicking it makes your status line
command also save the JSON Claude Code gives it to `~/Library/Caches/herdr-cost/claude-statusline.json`.
Your status line output doesn't change; the previous settings are kept in
`~/.claude/settings.json.herdr-cost.bak`.

**Per-model Claude limits** (e.g. "Weekly · Fable") are only available from Anthropic's
undocumented `oauth/usage` endpoint. To opt in, create `~/.config/herdr-app/agent-cost.json`:

```json
{ "claudeUsageApi": true }
```

The helper then reads your Claude Code sign-in from the Keychain (macOS asks once) and asks the
endpoint at most every 3 minutes. The token is never stored. If the endpoint fails, the panel falls
back to the status line numbers.

### How it works

- `mods/agent-cost/`: the Herdr mod, helper included. It runs the helper, then watches the folders the helper names
  (each tool's logs and the saved status line file) and runs it again ~300 ms after a change
  (at most every 1.5 s), with a 5-minute backstop.
- `helper/run.mjs` → `helper/src/cli.ts`: reads only the bytes appended to the logs since the last
  run, prices this month's requests and prints JSON with each tool's plan, limits, cost by model
  for today and the month, and the folders to watch. Try it: `node mods/agent-cost/helper/run.mjs --pretty`.
  - Claude: `~/.claude/projects/*/*.jsonl` and `*/subagents/*.jsonl`. Repeated lines of one reply are
    counted once (`message.id` + `requestId`). Plan from `~/.claude.json`.
  - Codex: `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`, and the `.jsonl.zst` archives Codex
    makes of finished ones (read once, continuing from the plain log's offset). Usage is the delta
    of `total_token_usage` between `token_count` events, priced at the model of the current turn.
    Plan and limits from the newest `rate_limits` on those same lines.
  - Read positions and this month's per-day token totals: `~/Library/Caches/herdr-cost/state.json`.
    Keeping the totals there means the month survives Claude Code deleting transcripts (after 30
    days by default). Deleting the file rebuilds it from whatever logs are still on disk.
- Prices: [LiteLLM's price list](https://github.com/BerriAI/litellm), downloaded at most daily,
  overridden by `mods/agent-cost/prices.json`. Cache reads, 5-minute vs 1-hour cache writes and long-context
  tiers are priced separately. A model with no price shows `$ —` instead of a guess.

### Adding another agent

Write an adapter in `mods/agent-cost/helper/src/adapters/` implementing `Adapter` from
`helper/src/types.ts` (its Herdr `program` key gives the icon), add it to `ADAPTERS` in `cli.ts`, and
add a fixture-based test in `test/`. The panel needs no change.

### Tests

```sh
node --test test/*.test.ts
```

### Not covered yet

Months before the current one, other machines, and Claude fast mode / priority-tier surcharges.
