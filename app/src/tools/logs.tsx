"use client";

import { useEffect, useRef, useState } from "react";
import type { OrderLifecycle } from "@01tx/fix-core";
import { cn } from "@/lib/utils";
import { Action, download, Input, Problem, Results, SAMPLE_LOG, useDictionary } from "../kit";
import type { LogReply, LogResult } from "../log.worker";

/** Text is analyzed as you type, a file as soon as it is opened. */
function useLog() {
  const [text, setText] = useState(SAMPLE_LOG);
  const [file, setFile] = useState<File | null>(null);
  const [state, setState] = useState<LogReply | null>(null);
  const worker = useRef<Worker | null>(null);
  const id = useRef(0);
  useEffect(() => {
    const source = file ?? text;
    const run = ++id.current;
    const t = setTimeout(() => {
      // A new worker for each run, so a large file can be abandoned at once.
      worker.current?.terminate();
      const w = new Worker(new URL("../log.worker.ts", import.meta.url), { type: "module" });
      worker.current = w;
      w.onmessage = (e: MessageEvent<LogReply>) => e.data.id === id.current && setState(e.data);
      w.onerror = () => setState({ id: run, error: "The log could not be read" });
      w.postMessage({ id: run, source });
    }, file ? 0 : 250);
    return () => clearTimeout(t);
  }, [text, file]);
  useEffect(() => () => worker.current?.terminate(), []);
  const input = file ? (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line-strong px-4 py-3 text-sm"><span><strong>{file.name}</strong> <span className="text-ink-soft">{(file.size / 1e6).toFixed(1)} MB</span></span><Action onClick={() => setFile(null)}>Close file</Action></div>
  ) : <Input label="FIX log. Paste text, open a file or drop one here" value={text} onChange={setText} sampleText={SAMPLE_LOG} rows={8} file={setFile} />;
  const status = state?.error ? <Problem>{state.error}</Problem> : state?.progress !== undefined ? <p role="status" className="text-ink-soft">Reading, {Math.round(state.progress * 100)}%</p> : null;
  const result = state?.result;
  return { input, status, result: result?.messages ? result : null, empty: result?.messages === 0 && (file || text.trim()) ? <p className="text-ink-soft">No FIX messages found.</p> : null };
}

function Sequence({ r }: { r: LogResult }) {
  return (
    <div className="space-y-4">
      <div className="overflow-x-auto rounded-xl border border-line"><table className="w-full min-w-[36rem] text-sm">
        <thead className="bg-surface-2 text-left text-xs text-ink-soft"><tr>{["Stream", "Messages", "First", "Highest", "Gaps", "Never recovered"].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
        <tbody>{r.streams.map((s) => <tr key={s.stream} className="border-t border-line"><td className="px-3 py-1.5 font-mono text-[13px]">{s.stream}</td><td className="px-3 py-1.5">{s.messages.toLocaleString("en-US")}</td><td className="px-3 py-1.5">{s.firstSeq}</td><td className="px-3 py-1.5">{s.lastSeq}</td><td className="px-3 py-1.5">{s.gaps}</td><td className={cn("px-3 py-1.5", s.unrecovered > 0 ? "text-down" : "text-up")}>{s.unrecovered}</td></tr>)}</tbody>
      </table></div>
      {r.sequence.length === 0 ? <p className="text-up">Every sequence is complete.</p> : (
        <ul className="max-h-96 space-y-1.5 overflow-auto text-sm">{r.sequence.slice(0, 500).map((i, n) => <li key={n} className="flex flex-wrap gap-x-4"><span className="w-20 font-mono text-ink-soft">line {i.line}</span><span className={i.severity === "error" ? "text-down" : i.severity === "warning" ? "text-warn" : "text-ink-soft"}>{i.message}</span><span className="font-mono text-ink-soft">{i.stream}</span></li>)}</ul>
      )}
      {r.sequence.length > 0 && <Action onClick={() => download("sequence-report.csv", `line,stream,kind,expected,received,message\n${r.sequence.map((i) => [i.line, `"${i.stream.replaceAll('"', '""')}"`, i.kind, i.expected, i.received, `"${i.message.replaceAll('"', '""')}"`].join(",")).join("\n")}`)}>Download report</Action>}
    </div>
  );
}

function Order({ o, open }: { o: OrderLifecycle; open: boolean }) {
  return (
    <details open={open} className="rounded-xl border border-line">
      <summary className="flex cursor-pointer flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm"><strong className={o.status === "Filled" ? "text-up" : o.status === "Rejected" ? "text-down" : "text-ink"}>{o.status}</strong><span className="font-mono">{o.side} {o.orderQty} {o.symbol}{o.price && ` @ ${o.price}`}</span><span className="text-ink-soft">filled {o.cumQty}{o.avgPx && o.cumQty !== "0" && ` at ${o.avgPx}`}</span>{o.issues.length > 0 && <span className="text-warn">{o.issues.length} {o.issues.length === 1 ? "finding" : "findings"}</span>}</summary>
      <div className="border-t border-line px-4 py-4">
        <ol className="ml-1 border-l border-line-strong">{o.events.map((e, i) => <li key={i} className="relative pb-4 pl-5 last:pb-0"><span aria-hidden className="absolute -left-[5px] top-1.5 size-2.5 rounded-full bg-accent" /><span className="text-sm text-ink">{e.summary}</span><span className="block font-mono text-xs text-ink-soft">{e.time?.slice(9)}{e.cumQty !== undefined && `  filled ${e.cumQty}, left ${e.leavesQty}`}</span></li>)}</ol>
        {o.issues.map((i, n) => <p key={n} className={cn("mt-3 text-sm", i.severity === "error" ? "text-down" : "text-warn")}>{i.message}</p>)}
        <p className="mt-3 break-all font-mono text-xs text-ink-soft">{o.clOrdIds.join(" → ")}{o.ackMs !== undefined && `, first report after ${o.ackMs} ms`}</p>
      </div>
    </details>
  );
}
function Orders({ r }: { r: LogResult }) {
  if (!r.orderCount) return <p className="text-ink-soft">There are no orders in this log.</p>;
  return <div className="space-y-3">{r.orders.map((o, i) => <Order key={o.id + i} o={o} open={i === 0} />)}{r.orderCount > r.orders.length && <p className="text-sm text-ink-soft">Showing {r.orders.length} of {r.orderCount.toLocaleString("en-US")} orders, those with findings first.</p>}</div>;
}

export function SequenceGaps() {
  const { input, status, result, empty } = useLog();
  return <div className="space-y-5">{input}{status}{empty}{result && <Sequence r={result} />}</div>;
}
export function OrderTimeline() {
  const { input, status, result, empty } = useLog();
  return <div className="space-y-5">{input}{status}{empty}{result && <><Orders r={result} /><Action onClick={() => download("orders.json", JSON.stringify(result.orders, null, 2), "application/json")}>Download as JSON</Action></>}</div>;
}
export function LogAnalyzer() {
  const { input, status, result: r, empty } = useLog();
  const dict = useDictionary(r?.begin);
  const [filter, setFilter] = useState("");
  const rows = r?.rows.filter((x) => !filter || x.text.toLowerCase().includes(filter.toLowerCase())).slice(0, 300) ?? [];
  return (
    <div className="space-y-8">
      <div className="space-y-5">{input}{status}{empty}</div>
      {r && <>
        <Results items={[["Messages", r.messages.toLocaleString("en-US"), r.truncated ? `${r.truncated} cut off before the checksum` : undefined], ["Never recovered", r.streams.reduce((n, s) => n + s.unrecovered, 0), "Missing sequence numbers"], ["Orders", r.orderCount.toLocaleString("en-US"), r.statuses.slice(0, 4).map(([s, n]) => `${n} ${s.toLowerCase()}`).join(", ")]]} />
        <section><h3 className="mb-3 text-ink">Message types</h3><ul className="flex flex-wrap gap-2 text-sm">{r.types.map(([t, n]) => <li key={t} className="rounded-full border border-line px-3 py-1 text-ink-soft"><span className="text-ink">{dict?.message(t)?.name ?? t}</span> {n.toLocaleString("en-US")}</li>)}</ul></section>
        <section><h3 className="mb-3 text-ink">Sequence numbers</h3><Sequence r={r} /></section>
        <section><h3 className="mb-3 text-ink">Orders, {r.findings} {r.findings === 1 ? "finding" : "findings"}</h3><Orders r={r} /></section>
        <section>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3"><h3 className="text-ink">Messages</h3><input aria-label="Filter messages" placeholder="Filter, e.g. 39=1" className="rounded-lg border border-line-strong bg-base px-3 py-1.5 text-sm" value={filter} onChange={(e) => setFilter(e.target.value)} /></div>
          <ol className="max-h-96 overflow-auto rounded-xl border border-line font-mono text-[13px]" tabIndex={0}>{rows.map((m) => <li key={m.ordinal} className="flex gap-3 border-b border-line px-3 py-1.5 last:border-0"><span className="w-12 shrink-0 text-right text-ink-soft">{m.line}</span><span className="w-40 shrink-0 truncate text-accent max-sm:hidden">{dict?.message(m.type)?.name ?? m.type}</span><span className="break-all text-ink-soft">{m.text}</span></li>)}</ol>
          <p className="mt-2 text-sm text-ink-soft">Showing {rows.length} messages{r.messages > r.rows.length && ` from the first ${r.rows.length.toLocaleString("en-US")}`}.</p>
        </section>
      </>}
    </div>
  );
}
