import { encode, parseUtcTimestamp, utcTimestamp, type FieldPair } from "./codec.ts";
import { Decimal } from "./decimal.ts";

/** Problem with something the user typed. The message is written for them. */
export class InputError extends Error {}

export function number(text: string, name: string, rule: "any" | "positive" | "not-negative" = "any"): Decimal {
  const d = Decimal.tryParse(text.trim().replace(/(?<=\d),(?=\d{3}(\D|$))/g, ""));
  if (!d) throw new InputError(`${name} is not a number`);
  if (rule === "positive" && d.sign() <= 0) throw new InputError(`${name} must be more than zero`);
  if (rule === "not-negative" && d.sign() < 0) throw new InputError(`${name} cannot be negative`);
  return d;
}

export interface PriceCheck {
  onTick: boolean;
  down: string;
  nearest: string;
  up: string;
  decimals: number;
  ticks: string;
}
export function checkPrice(price: Decimal, tick: Decimal): PriceCheck {
  const decimals = (tick.toPlain().split(".")[1] ?? "").length;
  // Down and up mean lower and higher price, also below zero.
  const at = (r: "down" | "up") => price.toStep(tick, price.sign() < 0 ? (r === "down" ? "up" : "down") : r);
  const show = (d: Decimal) => d.round(decimals).toString();
  return { onTick: price.isMultipleOf(tick), down: show(at("down")), nearest: show(price.toStep(tick)), up: show(at("up")), decimals, ticks: price.div(tick, 4).toPlain() };
}

/** Value of one pip in the quote currency, and in the account currency at `rate` (account units per quote unit). */
export function pipValue(quantity: Decimal, pip: Decimal, rate: Decimal): { quote: string; account: string } {
  const quote = quantity.mul(pip);
  return { quote: quote.toPlain(), account: quote.mul(rate).round(6).toPlain() };
}

export interface Slippage {
  /** Positive means a worse price than expected. */
  perUnit: string;
  bps: string;
  amount: string;
  result: "worse" | "better" | "none";
}
export function slippage(side: "buy" | "sell", expected: Decimal, executed: Decimal, quantity: Decimal): Slippage {
  const d = side === "buy" ? executed.sub(expected) : expected.sub(executed);
  return { perUnit: d.toPlain(), bps: d.mul(Decimal.of(10_000)).div(expected, 4).toPlain(), amount: d.mul(quantity).toPlain(), result: d.sign() > 0 ? "worse" : d.sign() < 0 ? "better" : "none" };
}

export interface Level { price: Decimal; size: Decimal }
/** Reads "price size" lines separated by space, tab, comma, semicolon, "@" or "x". */
export function parseLevels(text: string): Level[] {
  const out: Level[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    const parts = line.trim().split(/[\s,;@x]+/i).filter(Boolean);
    if (parts.length !== 2) throw new InputError(`Line ${i + 1} needs a price and a size`);
    out.push({ price: number(parts[0]!, `The price on line ${i + 1}`), size: number(parts[1]!, `The size on line ${i + 1}`, "positive") });
  });
  return out;
}
export function vwap(levels: Level[]): { vwap: string; quantity: string; notional: string } {
  if (!levels.length) throw new InputError("Enter at least one trade");
  const q = levels.reduce((n, l) => n.add(l.size), Decimal.ZERO);
  const n = levels.reduce((s, l) => s.add(l.price.mul(l.size)), Decimal.ZERO);
  return { vwap: n.div(q, 8).toPlain(), quantity: q.toPlain(), notional: n.toPlain() };
}
/** Fills `quantity` through the levels, best price first. */
export function sweep(levels: Level[], quantity: Decimal, side: "buy" | "sell"): { filled: string; average: string | null; worst: string | null; unfilled: string } {
  const sorted = [...levels].sort((a, b) => (side === "buy" ? a.price.cmp(b.price) : b.price.cmp(a.price)));
  let left = quantity, cost = Decimal.ZERO, worst: Decimal | null = null;
  for (const l of sorted) {
    if (left.isZero()) break;
    const q = Decimal.min(left, l.size);
    cost = cost.add(q.mul(l.price));
    left = left.sub(q);
    worst = l.price;
  }
  const filled = quantity.sub(left);
  return { filled: filled.toPlain(), average: filled.isZero() ? null : cost.div(filled, 8).toPlain(), worst: worst?.toPlain() ?? null, unfilled: left.toPlain() };
}

export interface LatencyStats { count: number; min: number; mean: number; stddev: number; max: number; percentiles: [number, number][] }
/** Nearest-rank percentiles: every value reported is one that was measured. */
export function latencyStats(values: number[], wanted = [50, 90, 95, 99, 99.9]): LatencyStats {
  if (!values.length) throw new InputError("Enter at least one measurement");
  const v = Float64Array.from(values).sort();
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  // The small subtraction absorbs float error, so p99.9 of 1000 values is number 999 and not 1000.
  const rank = (p: number) => v[Math.min(v.length, Math.max(1, Math.ceil((p / 100) * v.length - 1e-9))) - 1]!;
  return { count: v.length, min: v[0]!, max: v.at(-1)!, mean, stddev: Math.sqrt(v.reduce((s, x) => s + (x - mean) ** 2, 0) / v.length), percentiles: wanted.map((p) => [p, rank(p)]) };
}
export function parseMeasurements(text: string): number[] {
  return text.split(/[\s,;]+/).filter(Boolean).map((t, i) => {
    const n = Number(t);
    if (!Number.isFinite(n) || n < 0) throw new InputError(`Value ${i + 1} ("${t.slice(0, 20)}") is not a duration`);
    return n;
  });
}

export type TimeUnit = "s" | "ms" | "us" | "ns";
const NANOS: Record<TimeUnit, bigint> = { s: 1_000_000_000n, ms: 1_000_000n, us: 1000n, ns: 1n };
const MAX_DATE_NS = 8_640_000_000_000_000n * 1_000_000n;
/** Reads epoch numbers (the unit is guessed from the size), FIX UTCTimestamp values and ISO dates. Returns nanoseconds since 1970. */
export function parseTime(text: string, unit?: TimeUnit): { ns: bigint; read: string } {
  const t = text.trim();
  let ns: bigint, read: string;
  if (/^-?\d+(\.\d+)?$/.test(t) && !/^\d{8}$/.test(t)) {
    const digits = t.replace("-", "").split(".")[0]!.length;
    const u = unit ?? (digits <= 11 ? "s" : digits <= 14 ? "ms" : digits <= 17 ? "us" : "ns");
    ns = Decimal.of(t).mul(Decimal.of(NANOS[u])).round(0, "down").units;
    read = `Unix time in ${{ s: "seconds", ms: "milliseconds", us: "microseconds", ns: "nanoseconds" }[u]}`;
  } else {
    // Keeps digits finer than a millisecond, which Date cannot hold.
    const m = /^(.*:\d{2})\.(\d{1,9})(.*)$/.exec(t);
    const whole = m ? m[1]! + m[3]! : t;
    const fix = parseUtcTimestamp(whole);
    const iso = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?)?(Z|[+-]\d{2}:?\d{2})?$/.test(whole);
    const zoned = /(Z|[+-]\d{2}:?\d{2})$/.test(whole.slice(10));
    const ms = fix ?? (iso ? Date.parse(whole.length <= 10 ? whole : whole.replace(" ", "T") + (zoned ? "" : "Z")) : NaN);
    if (Number.isNaN(ms)) throw new InputError("Enter a Unix time, a FIX time such as 20260102-13:30:00.123, or an ISO date");
    ns = BigInt(ms) * 1_000_000n + BigInt((m?.[2] ?? "").padEnd(9, "0"));
    read = fix !== null ? "FIX UTCTimestamp" : `ISO 8601${!zoned && whole.length > 10 ? ", read as UTC" : ""}`;
  }
  if (ns > MAX_DATE_NS || ns < -MAX_DATE_NS) throw new InputError("That time is outside the supported range");
  return { ns, read };
}
export function describeTime(ns: bigint): Record<"iso" | "fix" | TimeUnit, string> {
  const floor = (d: bigint) => (ns >= 0n || ns % d === 0n ? ns / d : ns / d - 1n);
  const ms = Number(floor(1_000_000n));
  const sub = (((ns % 1_000_000_000n) + 1_000_000_000n) % 1_000_000_000n).toString().padStart(9, "0");
  const frac = sub.endsWith("000000") ? sub.slice(0, 3) : sub.endsWith("000") ? sub.slice(0, 6) : sub;
  return { iso: new Date(ms).toISOString().replace(/\.\d+Z/, `.${frac}Z`), fix: utcTimestamp(ms).replace(/\.\d+$/, `.${frac}`), s: String(floor(NANOS.s)), ms: String(floor(NANOS.ms)), us: String(floor(NANOS.us)), ns: String(ns) };
}

export type FixEngine = "quickfix" | "quickfixj" | "quickfixn" | "quickfixgo";
export interface SessionSettings {
  engine: FixEngine; role: "initiator" | "acceptor"; beginString: string; senderCompId: string; targetCompId: string; host: string; port: string; heartBtInt: string; startTime: string; endTime: string; timeZone: string; resetOnLogon: boolean; tls: boolean;
}
export function sessionConfig(s: SessionSettings): string {
  for (const [k, v] of Object.entries(s)) if (typeof v === "string" && /[\r\n\[\]]/.test(v)) throw new InputError(`${k} contains characters that are not allowed`);
  if (!s.senderCompId || !s.targetCompId) throw new InputError("Enter both CompIDs");
  const port = Number(s.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new InputError("The port must be between 1 and 65535");
  if (!/^[1-9]\d*$/.test(s.heartBtInt)) throw new InputError("The heartbeat must be a whole number of seconds");
  const init = s.role === "initiator", go = s.engine === "quickfixgo";
  const time = (t: string) => (/^\d{2}:\d{2}$/.test(t) ? `${t}:00` : t);
  const notes: string[] = [];
  const def: [string, string][] = [];
  if (!go) def.push(["ConnectionType", s.role]);
  if (init) def.push(["ReconnectInterval", "30"]);
  def.push(["FileStorePath", "store"], ["FileLogPath", "log"], ["StartTime", time(s.startTime)], ["EndTime", time(s.endTime)]);
  if (s.timeZone && s.timeZone !== "UTC") {
    if (s.engine === "quickfix") notes.push("QuickFIX for C++ reads session times as UTC. Convert the times above, or use UseLocalTime=Y.");
    else def.push(["TimeZone", s.timeZone]);
  }
  if (!go) def.push(["UseDataDictionary", "Y"]);
  const ses: [string, string][] = [["BeginString", s.beginString], ["SenderCompID", s.senderCompId], ["TargetCompID", s.targetCompId], ["HeartBtInt", s.heartBtInt]];
  if (init) ses.push(["SocketConnectHost", s.host || "127.0.0.1"], ["SocketConnectPort", s.port]);
  else (go ? def : ses).push(["SocketAcceptPort", s.port]);
  ses.push(["DataDictionary", `${s.beginString.replaceAll(".", "")}.xml`], ["ResetOnLogon", s.resetOnLogon ? "Y" : "N"]);
  if (s.tls) {
    if (s.engine === "quickfixj" || go) ses.push(["SocketUseSSL", "Y"]);
    else if (s.engine === "quickfixn") ses.push(["SSLEnable", "Y"]);
    else notes.push("QuickFIX for C++ needs its SSL initiator or acceptor class and certificate settings for TLS.");
  }
  const lines = (x: [string, string][]) => x.map(([k, v]) => `${k}=${v}`).join("\n");
  return `${notes.map((n) => `# ${n}\n`).join("")}[DEFAULT]\n${lines(def)}\n\n[SESSION]\n${lines(ses)}\n`;
}

export interface TestDataOptions { beginString: "FIX.4.2" | "FIX.4.4"; count: number; seed: number; symbols: string[]; sender: string; target: string; startMs: number }
/** Repeatable NewOrderSingle messages with synthetic values. Returns byte strings. */
export function testOrders(o: TestDataOptions): string[] {
  if (!Number.isInteger(o.count) || o.count < 1 || o.count > 10_000) throw new InputError("Choose between 1 and 10,000 messages");
  if (!o.symbols.length) throw new InputError("Enter at least one symbol");
  // Mulberry32: small, public domain, and enough for test data.
  let a = o.seed >>> 0;
  const rnd = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const base = new Map(o.symbols.map((s) => [s, 10_000 + Math.floor(rnd() * 190_000)]));
  let at = o.startMs;
  return Array.from({ length: o.count }, (_, i) => {
    at += 1 + Math.floor(rnd() * 2000);
    const symbol = o.symbols[Math.floor(rnd() * o.symbols.length)]!;
    const limit = rnd() < 0.7;
    const time = utcTimestamp(at);
    const f: FieldPair[] = [[35, "D"], [49, o.sender], [56, o.target], [34, String(i + 1)], [52, time], [11, `T${o.seed}-${i + 1}`], [21, "1"], [55, symbol], [54, rnd() < 0.5 ? "1" : "2"], [60, time], [38, String((1 + Math.floor(rnd() * 50)) * 100)], [40, limit ? "2" : "1"]];
    if (limit) f.push([44, Decimal.fromUnits(BigInt(base.get(symbol)! + Math.floor(rnd() * 201) - 100), 2).toString()]);
    f.push([59, limit ? "0" : "3"]);
    return encode(o.beginString, f);
  });
}
