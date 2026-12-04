import { stat } from "node:fs/promises";
import { join } from "node:path";
import { readJson, writeJson } from "./files.ts";
import { DAY, type Speed, type Tokens } from "./types.ts";

const LITELLM_URL = "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json";
// Named for the fields kept: a new set of fields needs a fresh download, not yesterday's copy.
const CACHE_FILE = "litellm-prices-v2.json";
const FETCH_TIMEOUT_MS = 5000;
// Long-context and service-tier variants. Batch, regional, audio and image prices aren't what an agent pays.
const KEEP_FIELD = /^(?:(?:input|output)_cost_per_token|cache_(?:read|creation)_input_token_cost(?:_above_1hr)?)(?:_above_\d+k_tokens)?(?:_(?:priority|ultrafast|flex))?$/;
// priceOf only looks up bare ids and these prefixes; the rest are resellers (bedrock/, azure/, ...).
const KEEP_MODEL = /^(?:anthropic\/|openai\/)?[^/]+$/;
// OpenAI prices each tier in its own fields; Anthropic gives Fast as a multiple of the standard price.
const TIER_SUFFIX: Record<Speed, string> = { standard: "", fast: "_priority", ultrafast: "_ultrafast", flex: "_flex" };

type Entry = Record<string, number>;
export type PriceTable = Record<string, Entry>;
/** USD per token of each kind. */
type Rates = Tokens;

/** A request's cost split by token kind, plus what caching saved and what it would cost at standard speed. */
export interface Cost {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  total: number;
  /** Cache reads priced as fresh input, minus what they cost. */
  saved: number;
  /** The same tokens at the standard tier. */
  standard: number;
}

function reduce(raw: Record<string, any>): PriceTable {
  const out: PriceTable = {};
  for (const [model, v] of Object.entries(raw)) {
    if (!KEEP_MODEL.test(model) || !v || typeof v !== "object") continue;
    const entry: Entry = {};
    for (const [k, n] of Object.entries(v)) if (KEEP_FIELD.test(k) && typeof n === "number") entry[k] = n;
    if (typeof v.provider_specific_entry?.fast === "number") entry.fast_multiplier = v.provider_specific_entry.fast;
    if (entry.input_cost_per_token !== undefined) out[model] = entry;
  }
  return out;
}

async function litellm(cacheDir: string): Promise<PriceTable> {
  const file = join(cacheDir, CACHE_FILE);
  const age = await stat(file).then((s) => Date.now() - s.mtimeMs, () => Infinity);
  if (age < DAY) return readJson(file, {});
  try {
    const res = await fetch(LITELLM_URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const table = reduce(await res.json());
    await writeJson(file, table);
    return table;
  } catch {
    return readJson(file, {});
  }
}

export async function loadPrices(cacheDir: string, overridesPath: string): Promise<PriceTable> {
  const { $comment, ...overrides } = await readJson<PriceTable & { $comment?: unknown }>(overridesPath, {});
  return { ...(await litellm(cacheDir)), ...overrides };
}

/** Rates from the fields ending in `suffix`, each falling back to `fallback`, then to the bare field. */
function rates(e: Entry, suffix = "", fallback?: Rates): Rates {
  const input = e[`input_cost_per_token${suffix}`] ?? fallback?.input ?? e.input_cost_per_token;
  const write5m = e[`cache_creation_input_token_cost${suffix}`] ?? fallback?.cacheWrite5m ?? e.cache_creation_input_token_cost ?? input;
  return {
    input,
    output: e[`output_cost_per_token${suffix}`] ?? fallback?.output ?? e.output_cost_per_token ?? 0,
    cacheRead: e[`cache_read_input_token_cost${suffix}`] ?? fallback?.cacheRead ?? e.cache_read_input_token_cost ?? input,
    cacheWrite5m: write5m,
    cacheWrite1h: e[`cache_creation_input_token_cost_above_1hr${suffix}`] ?? fallback?.cacheWrite1h ?? e.cache_creation_input_token_cost_above_1hr ?? write5m,
  };
}

const scale = (r: Rates, m: number): Rates => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v * m])) as Rates;

function entryOf(table: PriceTable, model: string): Entry | undefined {
  return [model, model.replace(/-\d{8}$/, ""), `anthropic/${model}`, `openai/${model}`].map((c) => table[c]).find(Boolean);
}

/** The prompt size past which a model charges its long-context rates, if it has them. */
function longThreshold(e: Entry): number | null {
  const tier = Object.keys(e).map((k) => /^input_cost_per_token_above_(\d+)k_tokens$/.exec(k)).find(Boolean);
  return tier ? Number(tier[1]) * 1000 : null;
}

const resolved = new WeakMap<PriceTable, Map<string, Rates | null>>();

/** A bucket's rates: its model, at long-context rates for "|long", at its tier's rates for "|fast" etc. */
function ratesOf(table: PriceTable, bucket: string): Rates | null {
  let cache = resolved.get(table);
  if (!cache) resolved.set(table, (cache = new Map()));
  if (cache.has(bucket)) return cache.get(bucket)!;

  const { model, long, speed } = parseBucket(bucket);
  const e = entryOf(table, model);
  let r: Rates | null = null;
  if (e) {
    const threshold = longThreshold(e);
    const longSuffix = long && threshold ? `_above_${threshold / 1000}k_tokens` : "";
    r = rates(e, longSuffix);
    const tier = TIER_SUFFIX[speed];
    if (tier && (e[`input_cost_per_token${longSuffix}${tier}`] ?? e[`input_cost_per_token${tier}`]) !== undefined) {
      r = rates(e, `${longSuffix}${tier}`, scale(r, 1));
    } else if (speed === "fast" && e.fast_multiplier) {
      r = scale(r, e.fast_multiplier);
    }
  }
  cache.set(bucket, r);
  return r;
}

export function priceOf(table: PriceTable, model: string): Rates | null {
  return ratesOf(table, model);
}

export function parseBucket(bucket: string): { model: string; long: boolean; speed: Speed } {
  const [model, ...flags] = bucket.split("|");
  const speed = (flags.find((f) => f !== "long") ?? "standard") as Speed;
  return { model, long: flags.includes("long"), speed };
}

/** The bucket a request's tokens are kept in: model, "|long" past its long-context threshold, "|<speed>" off the standard tier. */
export function bucketOf(table: PriceTable, model: string, promptTokens: number, speed: Speed = "standard"): string {
  const e = entryOf(table, model);
  const threshold = e ? longThreshold(e) : null;
  return [model, threshold && promptTokens > threshold ? "long" : "", speed === "standard" ? "" : speed].filter(Boolean).join("|");
}

export function costOf(table: PriceTable, bucket: string, t: Tokens): number | null {
  return costParts(table, bucket, t)?.total ?? null;
}

export function costParts(table: PriceTable, bucket: string, t: Tokens): Cost | null {
  const r = ratesOf(table, bucket);
  if (!r) return null;
  const { model, long } = parseBucket(bucket);
  const std = ratesOf(table, long ? `${model}|long` : model)!;
  const sumAt = (x: Rates) => (Object.keys(t) as (keyof Tokens)[]).reduce((usd, k) => usd + t[k] * x[k], 0);
  const c = {
    input: t.input * r.input,
    output: t.output * r.output,
    cacheRead: t.cacheRead * r.cacheRead,
    cacheWrite: t.cacheWrite5m * r.cacheWrite5m + t.cacheWrite1h * r.cacheWrite1h,
  };
  return { ...c, total: c.input + c.output + c.cacheRead + c.cacheWrite, saved: t.cacheRead * (r.input - r.cacheRead), standard: sumAt(std) };
}
