#!/bin/sh
# Run by ../install.sh with the installed mod's folder: points the mod at this checkout's helper,
# makes Claude Code's status line share its limits, and does the first (slowest) helper run.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
dest=$1
node_bin=$(command -v node || true)

[ -n "$node_bin" ] || { echo "node not found on PATH (need Node 22.18+ for .ts files)" >&2; exit 1; }
printf '{ "helper": "%s", "node": "%s" }\n' "$here/helper/run.mjs" "$node_bin" > "$dest/config.json"
"$node_bin" "$here/helper/src/install-statusline.ts"
"$node_bin" "$here/helper/run.mjs" >/dev/null
