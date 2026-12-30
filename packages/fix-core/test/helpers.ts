import { readFileSync } from "node:fs";
import { Dictionary, encode, type DictionaryVersion, type FieldPair } from "../src/index.ts";

export const dict = (v: DictionaryVersion = "FIX.4.4") =>
  new Dictionary(JSON.parse(readFileSync(new URL(`../dictionaries/${v}.json`, import.meta.url), "utf8")));
export const msg = (type: string, body: FieldPair[], seq = 1, opts: { begin?: string; from?: string; to?: string; time?: string; head?: FieldPair[] } = {}) =>
  encode(opts.begin ?? "FIX.4.4", [
    [35, type], [49, opts.from ?? "CLIENT"], [56, opts.to ?? "LP"], [34, String(seq)], [52, opts.time ?? "20260105-10:00:00.000"], ...(opts.head ?? []), ...body,
  ]);
export const order: FieldPair[] = [[11, "C1"], [55, "EURUSD"], [54, "1"], [60, "20260105-10:00:00.000"], [38, "1000000"], [40, "2"], [44, "1.08500"]];
