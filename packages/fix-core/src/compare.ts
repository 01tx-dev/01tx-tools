import { frame, fromByteString } from "./codec.ts";
import type { Dictionary } from "./dictionary.ts";

export interface FieldDiff {
  tag: number;
  /** 1 for the first time a tag appears, 2 for the second, and so on. */
  occurrence: number;
  name: string;
  left?: string;
  right?: string;
  status: "same" | "changed" | "added" | "removed";
}
/** Tags that differ between any two messages and are usually noise in a comparison. */
export const VOLATILE_TAGS: ReadonlySet<number> = new Set([9, 10, 34, 52, 122]);

/** Compares by tag and occurrence, so repeating group fields line up by position. */
export function compare(left: string, right: string, dict: Dictionary | null): FieldDiff[] {
  const index = (text: string) => {
    const counts = new Map<number, number>();
    const map = new Map<string, { tag: number; occurrence: number; value: string }>();
    for (const f of frame(text).fields) {
      const occurrence = (counts.get(f.tag) ?? 0) + 1;
      counts.set(f.tag, occurrence);
      map.set(`${f.tag}#${occurrence}`, { tag: f.tag, occurrence, value: fromByteString(f.value) });
    }
    return map;
  };
  const a = index(left);
  const b = index(right);
  const keys = [...a.keys()];
  for (const k of b.keys()) if (!a.has(k)) keys.push(k);
  return keys.map((k) => {
    const l = a.get(k);
    const r = b.get(k);
    const { tag, occurrence } = (l ?? r)!;
    return {
      tag, occurrence, name: dict?.field(tag)?.name ?? "",
      ...(l && { left: l.value }), ...(r && { right: r.value }),
      status: !l ? "added" : !r ? "removed" : l.value === r.value ? "same" : "changed",
    };
  });
}
