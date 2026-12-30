"use client";

import { useMemo, useState } from "react";
import { labelText, type Dictionary, type DictionaryVersion, type Layout } from "@01tx/fix-core";
import { Action, Copy, download, Output, Select, Text, useDictionary, versionOptions } from "../kit";

function useVersion(start: DictionaryVersion = "FIX.4.4") {
  const [version, setVersion] = useState<DictionaryVersion>(start);
  return { version, dict: useDictionary(version), picker: <Select label="FIX version" value={version} onChange={setVersion} options={versionOptions} /> };
}

function Members({ layout, dict, depth = 0 }: { layout: Layout; dict: Dictionary; depth?: number }) {
  return layout.members.map((m) => {
    const f = dict.field(m.tag);
    return [
      <tr key={`${depth}-${m.tag}`} className="border-t border-line">
        <td className="px-3 py-1.5 text-right font-mono text-accent">{m.tag}</td>
        <td className="px-3 py-1.5" style={{ paddingLeft: 12 + depth * 20 }}>{f?.name}{m.group && <span className="ml-2 text-xs text-ink-soft">group</span>}</td>
        <td className="px-3 py-1.5 text-ink-soft">{m.required ? "Required" : ""}</td>
        <td className="px-3 py-1.5 font-mono text-xs text-ink-soft">{f?.type}</td>
        <td className="px-3 py-1.5 text-ink-soft">{m.component}</td>
      </tr>,
      m.group && <Members key={`g-${depth}-${m.tag}`} layout={m.group} dict={dict} depth={depth + 1} />,
    ];
  });
}
export function DictionaryExplorer() {
  const { dict, picker, version } = useVersion();
  const [type, setType] = useState("D");
  const messages = dict?.allMessages() ?? [];
  const def = dict?.message(type) ?? (messages[0] && dict?.message(messages[0].msgType));
  const text = useMemo(() => {
    if (!dict || !def) return "";
    const walk = (l: Layout, d: number): string[] => l.members.flatMap((m) => [`${"  ".repeat(d)}${m.tag} ${dict.field(m.tag)?.name}${m.required ? " (required)" : ""}`, ...(m.group ? walk(m.group, d + 1) : [])]);
    return [`${version} ${def.name} (35=${def.msgType})`, ...walk(def.body, 1)].join("\n");
  }, [dict, def, version]);
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">{picker}<Select label="Message" value={def?.msgType ?? type} onChange={setType} options={messages.length ? messages.map((m) => [m.msgType, `${m.name} (${m.msgType})`] as const) : [["D", "NewOrderSingle (D)"]]} /></div>
      <div className="flex items-center gap-1.5"><Copy text={text} /><Action disabled={!text} onClick={() => download(`${version}-${def?.name}.txt`, text)}>Download</Action><Action onClick={() => setType("D")}>Reset</Action></div>
      {dict && def && (
        <div className="max-h-[40rem] overflow-auto rounded-xl border border-line" tabIndex={0} role="region" aria-label={`Fields of ${def.name}`}><table className="w-full min-w-[40rem] text-sm">
          <thead className="sticky top-0 bg-surface-2 text-left text-xs text-ink-soft"><tr><th className="px-3 py-2 text-right font-medium">Tag</th><th className="px-3 py-2 font-medium">Field</th><th className="px-3 py-2 font-medium">Presence</th><th className="px-3 py-2 font-medium">Type</th><th className="px-3 py-2 font-medium">Component</th></tr></thead>
          <tbody><Members layout={def.body} dict={dict} /></tbody>
        </table></div>
      )}
    </div>
  );
}

export function TagLookup() {
  const { dict, picker, version } = useVersion();
  const [query, setQuery] = useState("150");
  const found = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!dict || !q) return [];
    if (/^\d+$/.test(q)) return [dict.field(Number(q))].filter((f) => !!f);
    const all = dict.allFields();
    const flat = q.replace(/[\s_]/g, "");
    const rank = (n: string) => (n === flat ? 0 : n.startsWith(flat) ? 1 : n.includes(flat) ? 2 : 3);
    return all.filter((f) => rank(f.name.toLowerCase()) < 3 || Object.values(f.enums ?? {}).some((v) => labelText(v).toLowerCase().includes(q))).sort((a, b) => rank(a.name.toLowerCase()) - rank(b.name.toLowerCase()) || a.tag - b.tag);
  }, [dict, query]);
  const text = found.slice(0, 20).map((f) => [`${f.tag} ${f.name} (${f.type}, ${version})`, ...Object.entries(f.enums ?? {}).map(([k, v]) => `  ${k} = ${labelText(v)}`)].join("\n")).join("\n\n");
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-[1fr_14rem]"><Text label="Tag number, name or value" value={query} onChange={setQuery} placeholder="150, ExecType or partial" />{picker}</div>
      <div className="flex gap-1.5"><Action onClick={() => setQuery("150")}>Sample</Action><Action onClick={() => setQuery("")} disabled={!query}>Reset</Action><Copy text={text} /></div>
      {dict && query.trim() && found.length === 0 && <p className="text-ink-soft">Nothing found in {version}.{/^\d+$/.test(query) && Number(query) >= 5000 && Number(query) <= 9999 && " Tags from 5000 to 9999 are user defined, so check your counterparty's documentation."}</p>}
      <div className="space-y-4">
        {dict && found.slice(0, 20).map((f) => {
          const uses = dict.messagesUsing(f.tag);
          return (
            <article key={f.tag} className="rounded-xl border border-line p-4">
              <h3 className="text-ink"><span className="font-mono text-accent">{f.tag}</span> <strong>{f.name}</strong> <span className="ml-1 font-mono text-xs text-ink-soft">{f.type}</span></h3>
              {f.enums && <dl className="mt-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">{Object.entries(f.enums).map(([k, v]) => <div key={k} className="flex gap-3"><dt className="w-10 shrink-0 font-mono text-ink">{k}</dt><dd className="text-ink-soft">{labelText(v)}</dd></div>)}</dl>}
              <details className="mt-3 text-sm text-ink-soft"><summary className="cursor-pointer">Used in {uses.length} {uses.length === 1 ? "message" : "messages"}</summary><p className="mt-2 leading-relaxed">{uses.map((u) => `${u.name} (${u.msgType})${u.required ? ", required" : ""}`).join("; ")}</p></details>
            </article>
          );
        })}
      </div>
      {found.length > 20 && <p className="text-sm text-ink-soft">Showing 20 of {found.length}. Type more to narrow it down.</p>}
    </div>
  );
}

export function MessageTypes() {
  const { dict, picker, version } = useVersion();
  const [query, setQuery] = useState("");
  const rows = (dict?.allMessages() ?? []).filter((m) => m.msgType === query.trim() || m.name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-[1fr_14rem]"><Text label="Search by code or name" value={query} onChange={setQuery} placeholder="8 or ExecutionReport" />{picker}</div>
      <div className="flex gap-1.5"><Action onClick={() => setQuery("Order")}>Sample</Action><Action onClick={() => setQuery("")} disabled={!query}>Reset</Action></div>
      <div className="max-h-[36rem] overflow-auto rounded-xl border border-line" tabIndex={0} role="region" aria-label="Message types"><table className="w-full text-sm">
        <thead className="sticky top-0 bg-surface-2 text-left text-xs text-ink-soft"><tr><th className="px-3 py-2 font-medium">MsgType (35)</th><th className="px-3 py-2 font-medium">Name</th><th className="px-3 py-2 font-medium">Level</th></tr></thead>
        <tbody>{rows.map((m) => <tr key={m.msgType} className="border-t border-line"><td className="px-3 py-1.5 font-mono text-accent">{m.msgType}</td><td className="px-3 py-1.5">{m.name}</td><td className="px-3 py-1.5 text-ink-soft">{m.admin ? "Session" : "Application"}</td></tr>)}</tbody>
      </table></div>
      <Output label="As CSV" text={rows.length ? `MsgType,Name,Level\n${rows.map((m) => `${m.msgType},${m.name},${m.admin ? "session" : "application"}`).join("\n")}` : ""} file={`${version}-message-types.csv`} />
    </div>
  );
}
