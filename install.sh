#!/bin/sh
# Installs mods into Herdr: ./install.sh [name...], every mod when no name is given.
# A mod is a folder with mod/mod.json; mod/ is copied to Herdr's mods/<name>/, then the
# folder's setup.sh, if any, runs with that destination.
# Copied, not symlinked: Herdr doesn't draw a symlinked mod's icons. Run again after changing a mod.
set -eu
repo=$(cd "$(dirname "$0")" && pwd)
app_home=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
herdr_app=$(command -v herdr-app || echo "$HOME/.local/bin/herdr-app")

if [ $# -eq 0 ]; then
  set --
  for manifest in "$repo"/*/mod/mod.json; do
    set -- "$@" "$(basename "$(dirname "$(dirname "$manifest")")")"
  done
fi

for name in "$@"; do
  src=$repo/$name
  dest=$app_home/mods/$name
  [ -f "$src/mod/mod.json" ] || { echo "$name: no such mod (expected $src/mod/mod.json)" >&2; exit 1; }
  mkdir -p "$dest"
  cp -R "$src"/mod/. "$dest/"
  if [ -x "$src/setup.sh" ]; then "$src/setup.sh" "$dest"; fi
  "$herdr_app" check "$dest"
  echo "Installed $name to $dest"
done
