import { open, readFile, stat } from "node:fs/promises";
import { promisify } from "node:util";
import { zstdDecompress } from "node:zlib";

const unzstd = promisify(zstdDecompress);

/** Complete lines in `data`, advancing `cursor.offset` past them; a trailing partial line is left. */
function takeLines(data, cursor, lines) {
  const end = data.lastIndexOf(0x0a);
  if (end === -1) return;
  for (const line of data.subarray(0, end).toString("utf8").split("\n")) if (line) lines.push(line);
  cursor.offset += end + 1;
}

/**
 * Complete lines appended to `path` since `cursor`, advancing it past them. A trailing line
 * without its newline is left for the next call. A `.zst` archive of a log continues from the
 * same offset, since it holds the same bytes. A replaced or truncated log is read again from
 * the start, and `restarted` says so.
 */
export async function readNewLines(path, cursor) {
  const lines = [];
  const st = await stat(path).catch(() => null);
  if (!st) return { lines, restarted: false };

  if (path.endsWith(".zst")) {
    if (cursor.zst === st.size) return { lines, restarted: false };
    const data = await unzstd(await readFile(path));
    const restarted = data.length < cursor.offset;
    if (restarted) cursor.offset = 0;
    takeLines(data.subarray(cursor.offset), cursor, lines);
    cursor.zst = st.size;
    return { lines, restarted };
  }

  const restarted = (cursor.ino !== 0 && st.ino !== cursor.ino) || st.size < cursor.offset;
  if (restarted) cursor.offset = 0;
  cursor.ino = st.ino;
  if (st.size === cursor.offset) return { lines, restarted };

  const fh = await open(path, "r");
  try {
    const buf = Buffer.alloc(st.size - cursor.offset);
    const { bytesRead } = await fh.read(buf, 0, buf.length, cursor.offset);
    takeLines(buf.subarray(0, bytesRead), cursor, lines);
  } finally {
    await fh.close();
  }
  return { lines, restarted };
}
