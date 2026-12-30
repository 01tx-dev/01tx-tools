import { encode, toByteString, type FieldPair } from "./codec.ts";
import type { DecodedField, DecodedMessage } from "./decode.ts";
import type { Dictionary, Layout } from "./dictionary.ts";

export type JsonValue = string | JsonFields[];
export interface JsonFields {
  [name: string]: JsonValue;
}
export interface FixJson {
  header: JsonFields;
  body: JsonFields;
  trailer: JsonFields;
}

/** Field names become keys (tag number when unnamed) and repeating groups become arrays. Values stay strings. */
export function toJson(msg: DecodedMessage): FixJson {
  const convert = (fields: DecodedField[]): JsonFields =>
    Object.fromEntries(fields.map((f) => [f.name || String(f.tag), f.instances ? f.instances.map(convert) : f.value]));
  const section = (s: DecodedField["section"]) => convert(msg.fields.filter((f) => f.section === s));
  return { header: section("header"), body: section("body"), trailer: section("trailer") };
}

export class FixJsonError extends Error {}

/**
 * Builds a FIX message from JSON. Keys may be field names or tag numbers, and values
 * may be strings, numbers or booleans. Header and group entries are put in dictionary order;
 * BodyLength and CheckSum are calculated.
 */
export function fromJson(json: unknown, dict: Dictionary): string {
  if (!isObject(json)) throw new FixJsonError("Expected a JSON object");
  const sectioned = isObject(json.header) || isObject(json.body);
  const all: Record<string, unknown> = sectioned ? { ...obj(json.header), ...obj(json.body), ...obj(json.trailer) } : json;

  const tagOf = (key: string): number => {
    if (/^[1-9]\d*$/.test(key)) return Number(key);
    const tag = dict.tagByName(key);
    if (tag === undefined) throw new FixJsonError(`Unknown field "${key}" in ${dict.version}`);
    return tag;
  };
  const top = new Map<number, unknown>(Object.entries(all).map(([k, v]) => [tagOf(k), v]));
  const msgType = top.get(35);
  if (typeof msgType !== "string") throw new FixJsonError("MsgType (35) is required and must be a string");
  const def = dict.message(msgType);

  const emit = (tag: number, value: unknown, layout: Layout | undefined, out: FieldPair[]) => {
    if (Array.isArray(value)) {
      const group = layout?.byTag.get(tag)?.group;
      if (!group) throw new FixJsonError(`${dict.field(tag)?.name ?? `Tag ${tag}`} is not a repeating group here`);
      out.push([tag, String(value.length)]);
      for (const entry of value) {
        if (!isObject(entry)) throw new FixJsonError(`Entries of ${dict.field(tag)?.name} must be objects`);
        const items = new Map(Object.entries(entry).map(([k, v]) => [tagOf(k), v]));
        if (!items.has(group.first)) throw new FixJsonError(`Each ${dict.field(tag)?.name} entry needs ${dict.field(group.first)?.name} (${group.first})`);
        for (const m of group.members) if (items.has(m.tag)) emit(m.tag, items.get(m.tag), group, out), items.delete(m.tag);
        for (const [t, v] of items) emit(t, v, group, out);
      }
    } else out.push([tag, scalar(value, tag)]);
  };

  const pairs: FieldPair[] = [];
  const take = (tag: number, layout: Layout) => {
    if (!top.has(tag)) return;
    emit(tag, top.get(tag), layout, pairs);
    top.delete(tag);
  };
  const begin = scalar(top.get(8) ?? (dict.version.startsWith("FIX.5") ? "FIXT.1.1" : dict.version), 8);
  take(35, dict.header);
  for (const m of dict.header.members) take(m.tag, dict.header);
  const trailerTags = dict.trailer.members.map((m) => m.tag);
  for (const [tag, v] of top) if (!trailerTags.includes(tag)) emit(tag, v, def?.body, pairs);
  for (const tag of trailerTags) take(tag, dict.trailer);
  return encode(begin, pairs);
}

function scalar(v: unknown, tag: number): string {
  if (typeof v === "string") {
    if (v.includes("\x01")) throw new FixJsonError(`Value of tag ${tag} contains the SOH delimiter`);
    return toByteString(v);
  }
  if (typeof v === "boolean") return v ? "Y" : "N";
  if (typeof v === "number" && Number.isFinite(v)) {
    const s = String(v);
    if (/e/i.test(s)) throw new FixJsonError(`Write the value of tag ${tag} as a string`);
    return s;
  }
  throw new FixJsonError(`Unsupported value for tag ${tag}`);
}
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const obj = (v: unknown) => (isObject(v) ? v : {});
