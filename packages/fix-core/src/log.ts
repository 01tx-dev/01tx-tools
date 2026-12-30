import { parseUtcTimestamp, SOH, splitFields, toByteString, type RawField } from "./codec.ts";

export type Direction = "in" | "out" | "unknown";
export interface LogMessage {
  /** 1-based position among the messages found. */
  ordinal: number;
  line: number;
  direction: Direction;
  /** Timestamp text in front of the message on its line, if there was one. */
  logTime?: string;
  bytes: string;
  fields: RawField[];
  /** The message was cut off before CheckSum. */
  truncated: boolean;
}

const START = /8=FIXT?\.\d\.\d(?:SP\d)?([^0-9A-Za-z=][^9]{0,7}?)9=/g;
const MAX_MESSAGE = 1 << 20;

/**
 * Finds FIX messages in a log, chunk by chunk. Memory stays bounded by the largest single
 * message, so files of any size can be streamed through it. Works with any common delimiter,
 * line prefixes, several messages per line, and logs without newlines.
 */
export class FixLogScanner {
  private buffer = "";
  private line = 1;
  private count = 0;

  push(chunk: string): LogMessage[] {
    this.buffer += chunk;
    return this.drain(false);
  }
  flush(): LogMessage[] {
    const out = this.drain(true);
    this.buffer = "";
    return out;
  }

  private consume(n: number): void {
    for (let i = this.buffer.indexOf("\n"); i >= 0 && i < n; i = this.buffer.indexOf("\n", i + 1)) this.line++;
    this.buffer = this.buffer.slice(n);
  }

  private drain(final: boolean): LogMessage[] {
    const out: LogMessage[] = [];
    let offset = 0; // start of unconsumed text
    let line = this.line;
    const text = this.buffer;
    const countLines = (from: number, to: number) => {
      let n = 0;
      for (let i = text.indexOf("\n", from); i >= 0 && i < to; i = text.indexOf("\n", i + 1)) n++;
      return n;
    };
    for (;;) {
      START.lastIndex = offset;
      const m = START.exec(text);
      if (!m) break;
      const delim = m[1]!;
      const start = m.index;
      const from = start + m[0].length;
      const close = text.indexOf(`${delim}10=`, from);
      const newline = text.indexOf("\n", from);
      const cut = newline >= 0 && (close < 0 || newline < close);
      let end: number;
      if (cut) end = newline;
      else if (close >= 0) {
        end = close + delim.length + 6;
        if (!final && end + delim.length > text.length) break;
      } else if (final || text.length - start > MAX_MESSAGE) end = text.length;
      else break;
      const lineStart = Math.max(offset, text.lastIndexOf("\n", start) + 1);
      line += countLines(offset, start);
      out.push(this.build(text.slice(start, end), delim, text.slice(lineStart, start), line, cut || close < 0));
      line += countLines(start, end);
      offset = end;
    }
    this.line = line;
    // Keep the tail that may still grow into a message: everything from the last line, capped.
    const rest = text.slice(offset);
    this.buffer = rest;
    START.lastIndex = 0;
    if (!START.test(rest)) {
      const keep = Math.max(rest.lastIndexOf("\n") + 1, rest.length - 4096);
      if (keep > 0) this.consume(keep);
    }
    return out;
  }

  private build(raw: string, delim: string, prefix: string, line: number, truncated: boolean): LogMessage {
    let bytes = toByteString(delim === SOH ? raw : raw.replace(/\r$/, "").split(delim).join(SOH));
    if (!bytes.endsWith(SOH)) bytes += SOH;
    const time = /\d{4}-?\d\d-?\d\d[T \-]\d\d:\d\d:\d\d(?:[.,]\d+)?Z?|\d\d:\d\d:\d\d(?:[.,]\d+)?/.exec(prefix)?.[0];
    return { ordinal: ++this.count, line, direction: guessDirection(prefix), ...(time && { logTime: time }), bytes, fields: splitFields(bytes).fields, truncated };
  }
}

function guessDirection(prefix: string): Direction {
  if (/\b(outgoing|outbound|sent|send|sending|out|tx)\b|>>|->/i.test(prefix)) return "out";
  if (/\b(incoming|inbound|received|recv|receive|in|rx)\b|<<|<-/i.test(prefix)) return "in";
  return "unknown";
}

export const getField = (fields: readonly RawField[], tag: number): string | undefined => fields.find((f) => f.tag === tag)?.value;

export interface SequenceIssue {
  kind: "gap" | "duplicate" | "too-low" | "resent" | "reset" | "invalid";
  severity: "error" | "warning" | "info";
  stream: string;
  ordinal: number;
  line: number;
  expected: number;
  received: number;
  message: string;
}
export interface StreamSummary {
  stream: string;
  messages: number;
  firstSeq: number;
  lastSeq: number;
  gaps: number;
  missing: number;
  firstTime?: string;
  lastTime?: string;
}

/** Tracks MsgSeqNum per sender/target pair. Feed it messages in log order. */
export class SequenceAnalyzer {
  readonly issues: SequenceIssue[] = [];
  private readonly streams = new Map<string, StreamSummary & { next: number; open: Set<number> }>();
  private readonly maxIssues: number;
  constructor(maxIssues = 10_000) {
    this.maxIssues = maxIssues;
  }

  add(m: LogMessage): void {
    const get = (t: number) => getField(m.fields, t);
    const stream = `${get(49) ?? "?"} → ${get(56) ?? "?"}`;
    const seq = Number(get(34));
    const report = (kind: SequenceIssue["kind"], severity: SequenceIssue["severity"], expected: number, message: string) => {
      if (this.issues.length < this.maxIssues) this.issues.push({ kind, severity, stream, ordinal: m.ordinal, line: m.line, expected, received: seq, message });
    };
    if (!Number.isInteger(seq) || seq < 1) return report("invalid", "error", 0, "MsgSeqNum (34) is missing or not a positive integer");
    let s = this.streams.get(stream);
    const time = get(52);
    if (!s) this.streams.set(stream, (s = { stream, messages: 0, firstSeq: seq, lastSeq: seq, gaps: 0, missing: 0, next: seq, open: new Set(), ...(time && { firstTime: time }) }));
    s.messages++;
    if (time) s.lastTime = time;
    const type = get(35);
    const possDup = get(43) === "Y";
    const newSeq = Number(get(36));

    if (type === "4" && Number.isInteger(newSeq) && newSeq > 0) {
      if (get(123) === "Y") {
        if (seq > s.next) this.gap(s, seq, report);
        for (let n = seq; n < newSeq && s.open.size; n++) s.open.delete(n);
        if (seq !== s.next) report("resent", "info", s.next, `Gap fill moves ${seq} to ${newSeq}`);
        s.next = Math.max(s.next, newSeq);
      } else {
        report("reset", "warning", s.next, `SequenceReset in reset mode: next expected is ${newSeq}`);
        s.next = newSeq;
        s.open.clear();
      }
    } else if (type === "A" && !possDup && seq < s.next && (get(141) === "Y" || seq === 1)) {
      report("reset", "info", s.next, get(141) === "Y" ? "Sequence reset by Logon with ResetSeqNumFlag (141=Y)" : "Sequence restarted at 1 with a new Logon");
      s.next = seq + 1;
      s.open.clear();
    } else if (seq === s.next) s.next++;
    else if (seq > s.next) {
      this.gap(s, seq, report);
      s.next = seq + 1;
    } else if (possDup) {
      s.open.delete(seq);
      report("resent", "info", s.next, `Message ${seq} resent with PossDupFlag (43=Y)`);
    } else if (seq === s.next - 1) report("duplicate", "error", s.next, `MsgSeqNum ${seq} repeated without PossDupFlag`);
    else report("too-low", "error", s.next, `MsgSeqNum ${seq} is lower than expected ${s.next} and PossDupFlag is not set`);
    s.lastSeq = Math.max(s.lastSeq, s.next - 1);
  }

  private gap(s: { next: number; gaps: number; missing: number; open: Set<number> }, seq: number, report: (k: "gap", sev: "error", e: number, m: string) => void) {
    const n = seq - s.next;
    s.gaps++;
    s.missing += n;
    for (let i = s.next; i < seq && s.open.size < 100_000; i++) s.open.add(i);
    report("gap", "error", s.next, n === 1 ? `Message ${s.next} is missing` : `Messages ${s.next} to ${seq - 1} are missing (${n})`);
  }

  summary(): (StreamSummary & { unrecovered: number })[] {
    return [...this.streams.values()].map(({ next: _n, open, ...s }) => ({ ...s, unrecovered: open.size }));
  }
}

/** Milliseconds between two SendingTime-style timestamps, or null. */
export function elapsedMs(a: string | undefined, b: string | undefined): number | null {
  const x = a ? parseUtcTimestamp(a) : null;
  const y = b ? parseUtcTimestamp(b) : null;
  return x === null || y === null ? null : y - x;
}
