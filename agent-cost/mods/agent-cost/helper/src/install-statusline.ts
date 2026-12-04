// Makes Claude Code's status line command also save the JSON it is given, which carries
// the account's rate limits, where the helper reads them. Idempotent; backs up settings.json first.

import { copyFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { STATUSLINE_FILE } from "./adapters/claude.ts";
import { loadContext, readJson } from "./files.ts";

const MARK = "# herdr-cost";
const ctx = await loadContext();
const settingsPath = join(ctx.claudeDir, "settings.json");
const target = join(ctx.cacheDir, STATUSLINE_FILE);

const save = `case "$input" in *rate_limits*) mkdir -p '${ctx.cacheDir}' && printf '%s' "$input" > '${target}.$$' && mv '${target}.$$' '${target}';; esac ${MARK}\n`;

const settings = await readJson<any>(settingsPath, {});
const current: string | undefined = settings.statusLine?.type === "command" ? settings.statusLine.command : undefined;

if (current?.includes(MARK)) {
  console.log("Claude status line already shares its limits.");
} else {
  // Read stdin once, save it, then hand the same input to the original command.
  const command = current ? `input=$(cat); ${save}printf '%s' "$input" | { ${current}\n}` : `input=$(cat); ${save}`;
  await copyFile(settingsPath, `${settingsPath}.herdr-cost.bak`).catch(() => {});
  settings.statusLine = { ...(settings.statusLine ?? {}), type: "command", command };
  await writeFile(settingsPath, JSON.stringify(settings, null, 2) + "\n");
  console.log(`Claude status line now shares its limits (backup: ${settingsPath}.herdr-cost.bak).`);
}
