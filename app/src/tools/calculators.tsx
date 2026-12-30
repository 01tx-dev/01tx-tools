"use client";

import { useMemo, useState } from "react";
import { checkPrice, Decimal, describeTime, latencyStats, number, parseLevels, parseMeasurements, parseTime, pipValue, sessionConfig, slippage, sweep, testOrders, vwap, withDelimiter, type FixEngine, type SessionSettings, type TimeUnit } from "@01tx/fix-core";
import { Action, attempt, Copy, Input, Output, Problem, Results, Select, Text } from "../kit";

/** State for a small form, with sample, reset and copy buttons. */
function useForm<T extends Record<string, string>>(sample: T) {
  const [v, setV] = useState(sample);
  const set = (k: keyof T) => (value: string) => setV((o) => ({ ...o, [k]: value }));
  const blank = Object.fromEntries(Object.entries(sample).map(([k, x]) => [k, /\d/.test(x) ? "" : x])) as T;
  const isBlank = Object.entries(blank).some(([k, x]) => x === "" && v[k] === "");
  return { v, set, setV, isBlank, buttons: (copy: string) => <div className="flex gap-1.5"><Action onClick={() => setV(sample)}>Sample</Action><Action onClick={() => setV(blank)}>Reset</Action><Copy text={copy} /></div> };
}
const plain = (items: [string, React.ReactNode, string?][]) => items.map(([k, x]) => `${k}: ${x}`).join("\n");
function Answer({ form, result }: { form: { isBlank: boolean; buttons(copy: string): React.ReactNode }; result: ReturnType<typeof attempt<[string, string, string?][]>> }) {
  return <>{form.buttons(result.value ? plain(result.value) : "")}{form.isBlank ? <p className="text-sm text-ink-soft">Fill in all fields to see the result.</p> : result.error !== undefined ? <Problem>{result.error}</Problem> : <Results items={result.value!} />}</>;
}

export function Timestamp() {
  const f = useForm({ time: "1767607200123" });
  const [unit, setUnit] = useState<TimeUnit | "auto">("auto");
  const result = attempt(() => {
    const { ns, read } = parseTime(f.v.time, unit === "auto" ? undefined : unit);
    const d = describeTime(ns);
    return [["ISO 8601, UTC", d.iso, `Read as ${read}`], ["FIX UTCTimestamp", d.fix], ["Seconds", d.s], ["Milliseconds", d.ms], ["Microseconds", d.us], ["Nanoseconds", d.ns]] as [string, string, string?][];
  });
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-[1fr_14rem]"><Text label="Time" value={f.v.time} onChange={f.set("time")} placeholder="1767607200, 20260105-10:00:00.123 or 2026-01-05T10:00:00Z" /><Select label="Unit of a number" value={unit} onChange={setUnit} options={[["auto", "Detect"], ["s", "Seconds"], ["ms", "Milliseconds"], ["us", "Microseconds"], ["ns", "Nanoseconds"]]} /></div>
      <Action onClick={() => (setUnit("auto"), f.setV({ time: String(Date.now()) }))}>Use the current time</Action>
      <Answer form={f} result={result} />
    </div>
  );
}

export function PricePrecision() {
  const f = useForm({ price: "1.08503", tick: "0.00005" });
  const result = attempt(() => {
    const r = checkPrice(number(f.v.price, "The price"), number(f.v.tick, "The tick size", "positive"));
    return [["On tick", r.onTick ? "Yes" : "No", `${r.ticks} ticks`], ["Rounded down", r.down], ["Nearest", r.nearest], ["Rounded up", r.up], ["Decimals", String(r.decimals)]] as [string, string, string?][];
  });
  return <div className="space-y-5"><div className="grid gap-4 sm:grid-cols-2"><Text label="Price" inputMode="decimal" value={f.v.price} onChange={f.set("price")} /><Text label="Tick size" inputMode="decimal" value={f.v.tick} onChange={f.set("tick")} /></div><Answer form={f} result={result} /></div>;
}

export function PipValue() {
  const f = useForm({ quantity: "100,000", pip: "0.0001", rate: "1" });
  const result = attempt(() => {
    const r = pipValue(number(f.v.quantity, "The quantity", "positive"), number(f.v.pip, "The pip size", "positive"), number(f.v.rate, "The rate", "positive"));
    return [["Pip value, quote currency", r.quote], ["Pip value, account currency", r.account], ["Ten pips, account currency", Decimal.of(r.account).mul(Decimal.of(10)).toPlain()]] as [string, string, string?][];
  });
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-3"><Text label="Quantity, base currency" inputMode="decimal" value={f.v.quantity} onChange={f.set("quantity")} hint="1 standard lot is 100,000" /><Text label="Pip size" inputMode="decimal" value={f.v.pip} onChange={f.set("pip")} hint="0.01 for yen pairs" /><Text label="Quote to account rate" inputMode="decimal" value={f.v.rate} onChange={f.set("rate")} hint="1 when they are the same currency" /></div>
      <Answer form={f} result={result} />
    </div>
  );
}

export function SlippageTool() {
  const f = useForm({ expected: "1.08500", executed: "1.08512", quantity: "1,000,000" });
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const result = attempt(() => {
    const r = slippage(side, number(f.v.expected, "The expected price", "positive"), number(f.v.executed, "The executed price", "positive"), number(f.v.quantity, "The quantity", "positive"));
    const note = { worse: "Worse than expected", better: "Better than expected", none: "As expected" }[r.result];
    return [["Per unit", r.perUnit, note], ["Basis points", r.bps], ["Total, quote currency", r.amount]] as [string, string, string?][];
  });
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"><Select label="Side" value={side} onChange={setSide} options={[["buy", "Buy"], ["sell", "Sell"]]} /><Text label="Expected price" inputMode="decimal" value={f.v.expected} onChange={f.set("expected")} /><Text label="Executed price" inputMode="decimal" value={f.v.executed} onChange={f.set("executed")} /><Text label="Quantity" inputMode="decimal" value={f.v.quantity} onChange={f.set("quantity")} /></div>
      <Answer form={f} result={result} />
    </div>
  );
}

const TRADES = "1.08500 400000\n1.08502 350000\n1.08507 250000";
export function VwapTool() {
  const [text, setText] = useState(TRADES);
  const r = attempt(() => vwap(parseLevels(text)));
  const items: [string, string][] = r.value ? [["VWAP", r.value.vwap], ["Total size", r.value.quantity], ["Notional", r.value.notional]] : [];
  return <div className="space-y-5"><Input label="Trades, one per line: price then size" value={text} onChange={setText} sampleText={TRADES} rows={6} />{text.trim() && (r.error !== undefined ? <Problem>{r.error}</Problem> : <><Results items={items} /><Copy text={plain(items)} /></>)}</div>;
}

const BIDS = "1.08498 1000000\n1.08497 2000000\n1.08496 3500000\n1.08494 5000000";
const ASKS = "1.08502 1000000\n1.08503 1500000\n1.08505 4000000\n1.08508 5000000";
export function OrderBook() {
  const [bids, setBids] = useState(BIDS);
  const [asks, setAsks] = useState(ASKS);
  const [qty, setQty] = useState("3,000,000");
  const book = attempt(() => ({ bids: parseLevels(bids).sort((a, b) => b.price.cmp(a.price)), asks: parseLevels(asks).sort((a, b) => a.price.cmp(b.price)) }));
  const cost = attempt(() => {
    if (!book.value) return null;
    const q = number(qty, "The order size", "positive");
    return { buy: sweep(book.value.asks, q, "buy"), sell: sweep(book.value.bids, q, "sell") };
  });
  const items: [string, string, string?][] = [];
  if (book.value?.bids[0] && book.value.asks[0]) {
    const spread = book.value.asks[0].price.sub(book.value.bids[0].price);
    items.push(["Spread", spread.toPlain(), spread.sign() < 0 ? "The book is crossed" : spread.isZero() ? "The book is locked" : undefined]);
  }
  for (const side of ["buy", "sell"] as const) {
    const c = cost.value?.[side];
    if (c) items.push([`Average price to ${side}`, c.average ?? "No liquidity", c.unfilled !== "0" ? `${Number(c.unfilled).toLocaleString("en-US")} cannot be filled` : `Worst level ${c.worst}`]);
  }
  const max = book.value ? Math.max(1, ...[...book.value.bids, ...book.value.asks].map((l) => l.size.toNumber())) : 1;
  const row = (l: { price: Decimal; size: Decimal }, side: "bid" | "ask", i: number) => <tr key={`${side}${i}`}><td className={`px-3 py-1 ${side === "bid" ? "text-up" : "text-down"}`}>{l.price.toString()}</td><td className="px-3 py-1 text-right">{l.size.toNumber().toLocaleString("en-US")}</td><td className="w-1/2 px-3"><div className={`h-4 rounded-sm ${side === "bid" ? "bg-up/50" : "bg-down/50"}`} style={{ width: `${(l.size.toNumber() / max) * 100}%` }} /></td></tr>;
  return (
    <div className="space-y-5">
      <div className="grid gap-5 sm:grid-cols-2"><Input label="Bids: price then size" value={bids} onChange={setBids} sampleText={BIDS} /><Input label="Asks: price then size" value={asks} onChange={setAsks} sampleText={ASKS} /></div>
      <div className="sm:w-1/2"><Text label="Order size" inputMode="decimal" value={qty} onChange={setQty} /></div>
      {book.error !== undefined ? <Problem>{book.error}</Problem> : <>
        {cost.error !== undefined && qty.trim() && <Problem>{cost.error}</Problem>}
        {items.length > 0 && <Results items={items} />}
        <table className="w-full font-mono text-[13px]"><caption className="sr-only">Order book, asks above bids</caption><thead className="text-left font-sans text-xs text-ink-soft"><tr><th className="px-3 py-1 font-medium">Price</th><th className="px-3 py-1 text-right font-medium">Size</th><th className="px-3 py-1 font-medium">Depth</th></tr></thead><tbody>{[...book.value!.asks].reverse().map((l, i) => row(l, "ask", i))}</tbody><tbody className="border-t border-line-strong">{book.value!.bids.map((l, i) => row(l, "bid", i))}</tbody></table>
        <Copy text={plain(items)} />
      </>}
    </div>
  );
}

const LATENCIES = Array.from({ length: 200 }, (_, i) => (i % 40 === 39 ? 9 + (i % 7) : 1.1 + ((i * 37) % 23) / 10).toFixed(1)).join(" ");
export function LatencyTool() {
  const [text, setText] = useState(LATENCIES);
  const r = useMemo(() => attempt(() => {
    const values = parseMeasurements(text);
    const s = latencyStats(values);
    const n = Math.min(24, Math.max(1, Math.ceil(Math.sqrt(values.length))));
    const width = (s.max - s.min) / n || 1;
    const bars = new Array<number>(n).fill(0);
    for (const v of values) bars[Math.min(n - 1, Math.floor((v - s.min) / width))]++;
    return { s, bars, width };
  }), [text]);
  const show = (n: number) => String(Number(n.toPrecision(6)));
  const items: [string, string, string?][] = r.value ? [...r.value.s.percentiles.map(([p, v]): [string, string] => [`p${p}`, show(v)]), ["Maximum", show(r.value.s.max)], ["Minimum", show(r.value.s.min)], ["Mean", show(r.value.s.mean), `Standard deviation ${show(r.value.s.stddev)}`], ["Measurements", r.value.s.count.toLocaleString("en-US"), r.value.s.count < 1000 ? "Too few for a useful p99.9" : undefined]] : [];
  return (
    <div className="space-y-5">
      <Input label="Measurements, separated by spaces, commas or new lines" value={text} onChange={setText} sampleText={LATENCIES} />
      {text.trim() && (r.value === undefined ? <Problem>{r.error}</Problem> : <>
        <Results items={items} />
        <figure><div className="flex h-40 items-end gap-0.5 border-b border-line-strong" role="img" aria-label={`Histogram of ${r.value.s.count} measurements from ${show(r.value.s.min)} to ${show(r.value.s.max)}`}>{r.value.bars.map((b, i) => <div key={i} title={`${show(r.value.s.min + i * r.value.width)} to ${show(r.value.s.min + (i + 1) * r.value.width)}: ${b}`} className="flex-1 rounded-t-sm bg-accent/70" style={{ height: `${(b / Math.max(...r.value.bars)) * 100}%`, minHeight: b ? 2 : 0 }} />)}</div><figcaption className="mt-1.5 flex justify-between font-mono text-xs text-ink-soft"><span>{show(r.value.s.min)}</span><span>{show(r.value.s.max)}</span></figcaption></figure>
        <Copy text={plain(items)} />
      </>)}
    </div>
  );
}

const SETTINGS: SessionSettings = { engine: "quickfixj", role: "initiator", beginString: "FIX.4.4", senderCompId: "CLIENT01", targetCompId: "LP01", host: "fix.example.com", port: "9880", heartBtInt: "30", startTime: "17:00", endTime: "16:55", timeZone: "America/New_York", resetOnLogon: false, tls: true };
export function SessionConfig() {
  const [s, setS] = useState(SETTINGS);
  const set = <K extends keyof SessionSettings>(k: K) => (v: SessionSettings[K]) => setS({ ...s, [k]: v });
  const r = attempt(() => sessionConfig(s));
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-3">
        <Select<FixEngine> label="Engine" value={s.engine} onChange={set("engine")} options={[["quickfix", "QuickFIX (C++)"], ["quickfixj", "QuickFIX/J (Java)"], ["quickfixn", "QuickFIX/n (.NET)"], ["quickfixgo", "QuickFIX/Go"]]} />
        <Select label="Role" value={s.role} onChange={set("role")} options={[["initiator", "Initiator (connects)"], ["acceptor", "Acceptor (listens)"]]} />
        <Select label="FIX version" value={s.beginString} onChange={set("beginString")} options={["FIX.4.2", "FIX.4.3", "FIX.4.4"].map((x) => [x, x.replace(".", " ")] as const)} />
        <Text label="SenderCompID" value={s.senderCompId} onChange={set("senderCompId")} /><Text label="TargetCompID" value={s.targetCompId} onChange={set("targetCompId")} /><Text label="Heartbeat, seconds" inputMode="numeric" value={s.heartBtInt} onChange={set("heartBtInt")} />
        {s.role === "initiator" && <Text label="Host" value={s.host} onChange={set("host")} />}<Text label="Port" inputMode="numeric" value={s.port} onChange={set("port")} />
        <Text label="Session start" type="time" value={s.startTime} onChange={set("startTime")} /><Text label="Session end" type="time" value={s.endTime} onChange={set("endTime")} /><Text label="Time zone" value={s.timeZone} onChange={set("timeZone")} />
      </div>
      <div className="flex flex-wrap items-center gap-5 text-sm text-ink-soft"><label className="flex items-center gap-2"><input type="checkbox" checked={s.resetOnLogon} onChange={(e) => set("resetOnLogon")(e.target.checked)} /> Reset sequence numbers on logon</label><label className="flex items-center gap-2"><input type="checkbox" checked={s.tls} onChange={(e) => set("tls")(e.target.checked)} /> TLS</label><Action onClick={() => setS(SETTINGS)}>Sample</Action><Action onClick={() => setS({ ...SETTINGS, senderCompId: "", targetCompId: "", host: "" })}>Reset</Action></div>
      {r.error !== undefined ? <Problem>{r.error}</Problem> : <Output label="Settings file" text={r.value} file="session.cfg" />}
    </div>
  );
}

export function TestData() {
  const sampleForm = { count: "20", seed: "1", symbols: "AAPL, MSFT, EURUSD", sender: "CLIENT01", target: "LP01" };
  const [f, setF] = useState(sampleForm);
  const [version, setVersion] = useState<"FIX.4.2" | "FIX.4.4">("FIX.4.4");
  const [delimiter, setDelimiter] = useState<"|" | "\x01">("|");
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const r = useMemo(() => attempt(() => {
    if (!/^\d+$/.test(f.seed)) throw new Error("The seed must be a whole number");
    return testOrders({ beginString: version, count: Number(f.count), seed: Number(f.seed), symbols: f.symbols.split(/[\s,]+/).filter(Boolean), sender: f.sender || "CLIENT01", target: f.target || "LP01", startMs: Date.UTC(2026, 0, 5, 10) }).map((m) => withDelimiter(m, delimiter)).join("\n");
  }), [f, version, delimiter]);
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-3"><Select label="FIX version" value={version} onChange={setVersion} options={[["FIX.4.4", "FIX 4.4"], ["FIX.4.2", "FIX 4.2"]]} /><Text label="Number of orders" inputMode="numeric" value={f.count} onChange={set("count")} /><Text label="Seed" inputMode="numeric" value={f.seed} onChange={set("seed")} hint="The same seed gives the same orders" /><Text label="Symbols" value={f.symbols} onChange={set("symbols")} /><Text label="SenderCompID" value={f.sender} onChange={set("sender")} /><Text label="TargetCompID" value={f.target} onChange={set("target")} /><Select label="Delimiter" value={delimiter} onChange={setDelimiter} options={[["|", "Pipe  |"], ["\x01", "SOH (byte 1)"]]} /></div>
      <Action onClick={() => (setF(sampleForm), setVersion("FIX.4.4"), setDelimiter("|"))}>Reset</Action>
      {r.error !== undefined ? <Problem>{r.error}</Problem> : <Output label="Orders" text={r.value} file="test-orders.txt" />}
    </div>
  );
}
