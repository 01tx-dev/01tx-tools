"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { DICTIONARY_VERSIONS, Dictionary, labelText, versionForBeginString, type DecodedField, type DictionaryVersion, type Issue, type RawDictionary, encode, flatten, withDelimiter, type FieldPair } from "@01tx/fix-core";
import { cn } from "@/lib/utils";

const files: Record<DictionaryVersion, () => Promise<unknown>> = {
  "FIX.4.0": () => import("@01tx/fix-core/dictionaries/FIX.4.0.json"),
  "FIX.4.1": () => import("@01tx/fix-core/dictionaries/FIX.4.1.json"),
  "FIX.4.2": () => import("@01tx/fix-core/dictionaries/FIX.4.2.json"),
  "FIX.4.3": () => import("@01tx/fix-core/dictionaries/FIX.4.3.json"),
  "FIX.4.4": () => import("@01tx/fix-core/dictionaries/FIX.4.4.json"),
  "FIX.5.0SP2": () => import("@01tx/fix-core/dictionaries/FIX.5.0SP2.json"),
};
const loaded = new Map<DictionaryVersion, Promise<Dictionary>>();
export function loadDictionary(v: DictionaryVersion): Promise<Dictionary> {
  let p = loaded.get(v);
  if (!p) {
    p = files[v]().then((m) => new Dictionary((m as { default: RawDictionary }).default));
    p.catch(() => loaded.delete(v));
    loaded.set(v, p);
  }
  return p;
}
/** null while loading, or when the version is unknown. */
export function useDictionary(beginString: string | undefined): Dictionary | null {
  const v = versionForBeginString(beginString);
  const [dict, setDict] = useState<Dictionary | null>(null);
  useEffect(() => {
    let on = true;
    if (v) loadDictionary(v).then((d) => on && setDict(d), () => {});
    return () => {
      on = false;
    };
  }, [v]);
  return dict && dict.version === v ? dict : null;
}

const T = "20260105-10:00:00.000";
export const sample = (type: string, body: FieldPair[], seq = 1, from = "CLIENT01", to = "LP01", time = T, version = "FIX.4.4") =>
  withDelimiter(encode(version, [[35, type], [49, from], [56, to], [34, String(seq)], [52, time], ...body]), "|");
export const ORDER: FieldPair[] = [[11, "ORD-1001"], [21, "1"], [55, "EURUSD"], [54, "1"], [60, T], [38, "1000000"], [40, "2"], [44, "1.08500"], [59, "0"]];
const report = (seq: number, exec: string, type: string, status: string, last: [string, string] | null, cum: string, leaves: string, ms: string, cl: FieldPair[] = [[11, "ORD-1001"]]) =>
  sample("8", [[37, "LP-77"], ...cl, [17, exec], [150, type], [39, status], [55, "EURUSD"], [54, "1"], [38, "1000000"], ...(last ? ([[32, last[0]], [31, last[1]]] as FieldPair[]) : []), [151, leaves], [14, cum], [6, cum === "0" ? "0" : "1.08500"]], seq, "LP01", "CLIENT01", `20260105-10:00:00.${ms}`);
const CXL: FieldPair[] = [[11, "CXL-1002"], [41, "ORD-1001"]];
/** An order with a partial fill and a cancel. LP01 number 4 is missing on purpose. */
export const SAMPLE_LOG = [
  sample("A", [[98, "0"], [108, "30"]], 1, undefined, undefined, "20260105-09:59:58.000"), sample("A", [[98, "0"], [108, "30"]], 1, "LP01", "CLIENT01", "20260105-09:59:58.004"),
  sample("D", ORDER, 2), report(2, "E1", "0", "0", null, "0", "1000000", "012"), report(3, "E2", "F", "1", ["400000", "1.08500"], "400000", "600000", "013"),
  sample("F", [...CXL, [55, "EURUSD"], [54, "1"], [60, "20260105-10:00:05.000"], [38, "1000000"]], 3, undefined, undefined, "20260105-10:00:05.000"),
  report(5, "E4", "4", "4", null, "400000", "0", "900", CXL).replace("10:00:00.900", "10:00:05.009"),
].map((m, i) => (i === 6 ? resum(m) : m)).join("\n");
function resum(m: string) {
  const fields = m.split("|").filter(Boolean).map((f): FieldPair => [Number(f.slice(0, f.indexOf("="))), f.slice(f.indexOf("=") + 1)]);
  return withDelimiter(encode("FIX.4.4", fields), "|");
}

const control = "rounded-lg border border-line-strong bg-base text-sm text-ink placeholder:text-ink-faint";
export const inputClass = cn(control, "w-full min-w-0 px-3 py-2");

export function Action({ children, className, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" className={cn("rounded-full border border-line-strong px-3 py-1 text-xs text-ink-soft hover:border-accent-line hover:text-ink disabled:opacity-40", className)} {...rest}>{children}</button>;
}
export function Labeled({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1.5 block text-sm text-ink-soft">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-ink-soft">{hint}</span>}
    </label>
  );
}
export function Text({ label, value, onChange, hint, mono = true, ...rest }: { label: string; value: string; onChange(v: string): void; hint?: ReactNode; mono?: boolean } & Omit<React.InputHTMLAttributes<HTMLInputElement>, "onChange" | "value">) {
  return <Labeled label={label} hint={hint}><input className={cn(inputClass, mono && "font-mono")} spellCheck={false} autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} {...rest} /></Labeled>;
}
export function Select<V extends string>({ label, value, onChange, options }: { label: string; value: V; onChange(v: NoInfer<V>): void; options: readonly (readonly [NoInfer<V>, string])[] }) {
  return <Labeled label={label}><select className={inputClass} value={value} onChange={(e) => onChange(e.target.value as V)}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Labeled>;
}
export const versionOptions = DICTIONARY_VERSIONS.map((v) => [v, v === "FIX.5.0SP2" ? "FIX 5.0 SP2" : v.replace(".", " ")] as const);

/** Input box with sample and reset. Text never leaves the page. */
export function Input({ label, value, onChange, sampleText, rows = 5, file }: { label: string; value: string; onChange(v: string): void; sampleText: string; rows?: number; file?: (f: File) => void }) {
  const id = useId();
  return (
    <div onDragOver={(e) => file && e.preventDefault()} onDrop={(e) => {
      const f = e.dataTransfer.files[0];
      if (file && f) {
        e.preventDefault();
        file(f);
      }
    }}>
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={id} className="text-sm text-ink-soft">{label}</label>
        <span className="flex gap-1.5">
          {file && <label className="cursor-pointer rounded-full border border-line-strong px-3 py-1 text-xs text-ink-soft focus-within:outline-2 focus-within:outline-accent hover:border-accent-line hover:text-ink">Open file<input type="file" className="sr-only" onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) file(f);
            e.target.value = "";
          }} /></label>}
          <Action onClick={() => onChange(sampleText)}>Sample</Action>
          <Action onClick={() => onChange("")} disabled={!value}>Reset</Action>
        </span>
      </div>
      <textarea id={id} rows={rows} spellCheck={false} autoComplete="off" className={cn(control, "block w-full resize-y break-all p-3 font-mono text-[13px] leading-relaxed")} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

export function Copy({ text }: { text: string }) {
  const [state, setState] = useState("Copy");
  return (
    <Action disabled={!text} onClick={() => {
      navigator.clipboard.writeText(text).then(() => setState("Copied"), () => setState("Could not copy"));
      setTimeout(() => setState("Copy"), 1500);
    }}><span aria-live="polite">{state}</span></Action>
  );
}
export function download(name: string, text: string, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function Output({ label, text, file }: { label: string; text: string; file?: string }) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="text-sm text-ink-soft">{label}</span>
        <span className="flex gap-1.5"><Copy text={text} />{file && <Action disabled={!text} onClick={() => download(file, text)}>Download</Action>}</span>
      </div>
      <pre tabIndex={0} aria-label={label} className="max-h-[28rem] min-h-12 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-line bg-base p-3 font-mono text-[13px] leading-relaxed text-ink">{text}</pre>
    </div>
  );
}
export function Problem({ children }: { children: ReactNode }) {
  return <p role="alert" className="rounded-lg border border-down/40 px-3 py-2 text-sm text-down">{children}</p>;
}
export function Results({ items }: { items: [string, ReactNode, string?][] }) {
  return (
    <dl className="grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-3" aria-live="polite">
      {items.map(([label, value, hint]) => (
        <div key={label} className="bg-surface p-4">
          <dt className="text-xs text-ink-soft">{label}</dt>
          <dd className="mt-1 break-all font-mono text-lg text-ink">{value}</dd>
          {hint && <dd className="mt-1 text-xs text-ink-soft">{hint}</dd>}
        </div>
      ))}
    </dl>
  );
}
/** Runs a calculation and turns a thrown error into text for the reader. */
export function attempt<T>(fn: () => T): { value: T; error?: undefined } | { value?: undefined; error: string } {
  try {
    return { value: fn() };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export function FieldTable({ fields, issues = [] }: { fields: DecodedField[]; issues?: Issue[] }) {
  const bad = new Map(issues.filter((i) => i.index !== undefined).map((i) => [i.index!, i.severity]));
  return (
    <div className="max-h-[36rem] overflow-auto rounded-xl border border-line" tabIndex={0} role="region" aria-label="Fields">
      <table className="w-full min-w-[34rem] text-sm">
        <thead className="sticky top-0 bg-surface-2 text-left text-xs text-ink-soft"><tr><th className="px-3 py-2 text-right font-medium">Tag</th><th className="px-3 py-2 font-medium">Field</th><th className="px-3 py-2 font-medium">Value</th><th className="px-3 py-2 font-medium">Meaning</th></tr></thead>
        <tbody className="font-mono text-[13px]">
          {flatten(fields).map(({ field: f, depth, entry }) => (
            <tr key={f.index} className={cn("border-t border-line", bad.get(f.index) === "error" && "bg-down/10", bad.get(f.index) === "warning" && "bg-warn/10")}>
              <td className="px-3 py-1.5 text-right text-accent">{f.tag}</td>
              <td className="whitespace-nowrap px-3 py-1.5 text-ink-soft" style={{ paddingLeft: 12 + depth * 18 }}>{entry && <span className="mr-1.5 text-ink-soft">{entry}.</span>}{f.name || "not in dictionary"}</td>
              <td className="break-all px-3 py-1.5 text-ink">{f.value}</td>
              <td className="px-3 py-1.5 font-sans text-ink-soft">{f.label && labelText(f.label)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function Issues({ issues }: { issues: Issue[] }) {
  return (
    <ul className="space-y-1.5 text-sm">
      {issues.map((i, n) => (
        <li key={n} className="flex gap-3">
          <span className={cn("w-16 shrink-0", i.severity === "error" ? "text-down" : i.severity === "warning" ? "text-warn" : "text-ink-soft")}>{i.severity === "error" ? "Error" : i.severity === "warning" ? "Warning" : "Note"}</span>
          <span className="text-ink">{i.message}</span>
        </li>
      ))}
    </ul>
  );
}
