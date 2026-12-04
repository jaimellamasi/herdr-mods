# Agent Cost

![Agent Cost](preview.png)

What your coding agents would cost at API prices, and how much of your subscription limits is
left, for Claude Code and Codex in the [Herdr](https://herdr.dev) desktop app. Cost comes from
every log on this computer, priced per token kind (cache reads and writes, long context, Fast),
with 90 days of history in a dashboard.

**Compact pane**: this month's cost per agent and per model in whole dollars, and each limit on its
own line, like "Session ━━ 78% left · resets 9m" (amber "out in 2h" when the pace so far runs it
out before the reset). Herdr docks it on the right the first time it sees the mod. It also fits the
bottom of the default sidebar: copy the default layout
(`herdr-app do layout.clone '{"name":"main","as":"main-cost"}'`) and add
`{ "type": "block", "content": { "mod": "agent-cost" }, "size": { "px": 290 } }` to the `sidebar`
column, just before `sidebar-footer`.

**Dashboard**: click the pane's header, or run `mod.open agent-cost` from the command palette, for
the last 7, 30 or 90 days or this month: the total and each tool's cost, sessions and tokens; a
daily cost chart per tool (hover a day); processed, cached and uncached input, output and what
caching saved; cost by token type and by speed (with the premium Fast cost over standard); and a
breakdown by model or by day. The helper keeps each day's totals for 90 days, so history survives
the tools deleting their logs (Claude Code does after 30 days by default), but it can't recover
logs deleted before it first ran.

Cost is tokens × list price: what the same usage would cost on the API, not what your plan bills.
A `+` means some model has no known price (add one to `mods/agent-cost/prices.json`).

## Install

Paste this to your coding agent (it reads the files first and tells you what the mod touches):

```
Read ~/.config/herdr-app/AGENTS.md, then add this mod: herdr.dev/mods/jaimellamasi/agent-cost
```

Or copy it yourself:

```sh
git clone https://github.com/jaimellamasi/herdr-mods.git
cp -R herdr-mods/agent-cost/mods/agent-cost ~/.config/herdr-app/mods/
```

Needs Node 22.15+ on your PATH. There is nothing else to set up. To update, copy the folder again.

**Claude's limits**: Claude Code passes them only to its status line command, so until that is set
up, Claude's row shows a **Show Claude's limits** button. Clicking it makes your status line
command also save the JSON Claude Code gives it to `~/Library/Caches/herdr-cost/claude-statusline.json`.
Your status line output doesn't change; the previous settings are kept in
`~/.claude/settings.json.herdr-cost.bak`.

## How it works

- `mods/agent-cost/`: the Herdr mod. `main.js` picks the view, `compact.js` and `dashboard.js` draw
  it, `runner.js` runs the helper and watches the folders it names (each tool's logs and the saved
  status line file), running it again ~300 ms after a change (at most every 1.5 s), with a
  5-minute backstop.
- `mods/agent-cost/helper/`: plain JavaScript run by Node, no dependencies. `cli.js` reads only the
  bytes appended to the logs since the last run, prices them and prints one JSON report. Try it:
  `node mods/agent-cost/helper/cli.js --pretty`.
  - Claude (`claude.js`): `~/.claude/projects/*/*.jsonl` and `*/subagents/*.jsonl`. Repeated lines
    of one reply are counted once (`message.id` + `requestId`).
  - Codex (`codex.js`): `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`, and the `.jsonl.zst`
    archives Codex makes of finished ones (continuing from the plain log's offset). Usage is the
    delta of `total_token_usage` between `token_count` events, priced at the model of the current
    turn. Limits from the newest `rate_limits` on those same lines.
  - Read positions and per-day token totals: `~/Library/Caches/herdr-cost/state.json`. Deleting it
    rebuilds it from whatever logs are still on disk.
- Prices (`pricing.js`): [LiteLLM's price list](https://github.com/BerriAI/litellm), downloaded at
  most daily, overridden by `prices.json`. Cache reads, 5-minute vs 1-hour cache writes, long
  context and Fast are priced separately. A model with no price shows `$ —` instead of a guess.

## Adding another agent

Write an adapter like `helper/claude.js` (the shape is described at the top of `helper/cli.js`; its
Herdr `program` key gives the icon), add it to `ADAPTERS` in `cli.js`, and add a fixture-based test
in `test/`. The views need no change.

## Tests

Node's built-in test runner, no dependencies:

```sh
node --test test/*.test.js
node --test --experimental-test-coverage test/*.test.js   # with coverage
```

## Not covered yet

Other machines, and Linux or Windows paths.
