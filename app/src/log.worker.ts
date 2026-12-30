import { FixLogScanner, fromByteString, LifecycleAnalyzer, maskMessage, SequenceAnalyzer, withDelimiter, type OrderLifecycle, type SequenceIssue } from "@01tx/fix-core";

export interface LogRow { ordinal: number; line: number; type: string; seq: string; from: string; time: string; text: string }
export interface LogResult { messages: number; truncated: number; types: [string, number][]; streams: ReturnType<SequenceAnalyzer["summary"]>; sequence: SequenceIssue[]; orders: OrderLifecycle[]; orderCount: number; findings: number; statuses: [string, number][]; rows: LogRow[]; begin: string }
export type LogReply = { id: number; progress?: number; result?: LogResult; error?: string };

const send = (r: LogReply) => (self as unknown as { postMessage(m: LogReply): void }).postMessage(r);
const count = (items: string[]) => [...items.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1]);

// The log is read here, inside the browser. Nothing is sent anywhere.
self.onmessage = async (e: MessageEvent<{ id: number; source: File | string }>) => {
  const { id, source } = e.data;
  try {
    const blob = typeof source === "string" ? new Blob([source]) : source;
    const scanner = new FixLogScanner();
    const sequence = new SequenceAnalyzer(1000);
    const life = new LifecycleAnalyzer();
    const types = new Map<string, number>();
    const rows: LogRow[] = [];
    let messages = 0, truncated = 0, done = 0, shown = 0, begin = "";
    const take = (list: ReturnType<FixLogScanner["push"]>) => {
      for (const m of list) {
        const get = (t: number) => m.fields.find((f) => f.tag === t)?.value ?? "";
        messages++;
        if (m.truncated) truncated++;
        begin ||= get(8);
        types.set(get(35), (types.get(get(35)) ?? 0) + 1);
        sequence.add(m);
        life.add(m.ordinal, m.fields);
        if (rows.length < 5000) rows.push({ ordinal: m.ordinal, line: m.line, type: get(35), seq: get(34), from: get(49), time: get(52), text: fromByteString(withDelimiter(maskMessage(m.bytes), "|")) });
      }
    };
    const reader = blob.stream().pipeThrough(new TextDecoderStream()).getReader();
    for (;;) {
      const { value, done: end } = await reader.read();
      if (end) break;
      take(scanner.push(value));
      done += value.length;
      if (done - shown > 4 << 20) send({ id, progress: (shown = done) / blob.size });
    }
    take(scanner.flush());
    const orders = life.result();
    const bad = orders.filter((o) => o.issues.length);
    send({ id, result: {
      messages, truncated, begin, rows, types: [...types].sort((a, b) => b[1] - a[1]), streams: sequence.summary(), sequence: sequence.issues,
      orders: [...bad, ...orders.filter((o) => !o.issues.length)].slice(0, 200), orderCount: orders.length, findings: bad.reduce((n, o) => n + o.issues.length, 0), statuses: count(orders.map((o) => o.status)),
    } });
  } catch (err) {
    send({ id, error: (err as Error).message });
  }
};
