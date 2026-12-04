# herdr-mods

Mods for the [Herdr](https://herdr.dev) desktop app.

| Mod | What it does |
|---|---|
| [cost](cost/) | API-equivalent cost and subscription limits for Claude Code and Codex: a side panel, a compact sidebar pane and a 90-day dashboard. |

## Install

```sh
git clone https://github.com/jaimellamasi/herdr-mods.git
cd herdr-mods
./install.sh          # every mod
./install.sh cost     # or just the ones you name
```

Each mod's README lists what it needs. Run the install again after pulling changes.

## Layout of this repo

Each mod is a folder: `mod/` is what gets copied into `~/.config/herdr-app/mods/<name>/`, an
optional `setup.sh` does whatever else the mod needs, and `RECIPE.md` describes it so an agent can
rebuild it from scratch.

## License

[MIT](LICENSE)
