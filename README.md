# herdr-mods

Mods for the [Herdr](https://herdr.dev) desktop app.

| Mod | What it does |
|---|---|
| [agent-cost](agent-cost/) | API-equivalent cost and subscription limits for Claude Code and Codex: a side panel, a compact sidebar pane and a 90-day dashboard. |

## Install

Paste this to your coding agent, with the mod's name:

```
Read ~/.config/herdr-app/AGENTS.md, then add this mod: herdr.dev/mods/jaimellamasi/agent-cost
```

Or copy the mod's folder yourself:

```sh
git clone https://github.com/jaimellamasi/herdr-mods.git
cp -R herdr-mods/agent-cost/mods/agent-cost ~/.config/herdr-app/mods/
```

Each mod's README lists what it needs.

## Layout of this repo

Each mod is a folder laid out the way Herdr shares mods: `mods/<name>/` is what goes into
`~/.config/herdr-app/mods/`, `RECIPE.md` is the brief another agent can rebuild it from,
`preview.png` is its screenshot, and `test/` holds its tests (not copied).

```sh
node --test agent-cost/test/*.test.ts
```

## License

[MIT](LICENSE)
