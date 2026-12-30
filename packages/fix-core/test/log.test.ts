import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { FixLogScanner, LifecycleAnalyzer, SequenceAnalyzer, SOH, withDelimiter, type FieldPair, type LogMessage } from "../src/index.ts";
import { msg, order } from "./helpers.ts";

const scan = (text: string, size = text.length || 1): LogMessage[] => {
  const s = new FixLogScanner();
  const out: LogMessage[] = [];
  for (let i = 0; i < text.length; i += size) out.push(...s.push(text.slice(i, i + size)));
  return [...out, ...s.flush()];
};
const seqs = (nums: [number, FieldPair[]?, string?][]) => {
  const a = new SequenceAnalyzer();
  scan(nums.map(([n, extra, type]) => msg(type ?? "0", extra ?? [], n)).join("\n")).forEach((m) => a.add(m));
  return a;
};

describe("log scanner", () => {
  const messages = [msg("A", [[98, "0"], [108, "30"]], 1), msg("D", order, 2), msg("0", [], 3)];
  const log = messages.map((m, i) => `2026-01-05 10:00:0${i}.000 ${i % 2 ? "Incoming" : "Outgoing"} : ${withDelimiter(m, "|")}\r\nsome other line\n`).join("");
  it("gives the same result for any chunk size", async () => {
    const whole = scan(log);
    expect(whole.map((m) => m.bytes)).toEqual(messages);
    expect(whole.map((m) => [m.line, m.direction, m.logTime])).toEqual([[1, "out", "2026-01-05 10:00:00.000"], [3, "in", "2026-01-05 10:00:01.000"], [5, "out", "2026-01-05 10:00:02.000"]]);
    await fc.assert(fc.property(fc.integer({ min: 1, max: 400 }), (n) => { expect(scan(log, n)).toEqual(whole); }));
  });
  it("reads logs with no newlines, mixed text and cut-off messages", () => {
    expect(scan(messages.join("")).map((m) => m.bytes)).toEqual(messages);
    const cut = scan(`${messages[1]!.slice(0, 80)}\n${messages[2]}\n`, 7);
    expect(cut.map((m) => m.truncated)).toEqual([true, false]);
    expect(scan("nothing to see\n".repeat(50), 11)).toEqual([]);
  });
  it("keeps memory bounded on text without messages", () => {
    const s = new FixLogScanner();
    for (let i = 0; i < 200; i++) s.push("x".repeat(65536));
    expect((s as unknown as { buffer: string }).buffer.length).toBeLessThanOrEqual(4096);
  });
});

describe("sequence analyzer", () => {
  it("is quiet on a clean stream", () => expect(seqs([[1], [2], [3]]).issues).toEqual([]));
  it("finds a gap and its recovery", () => {
    const a = seqs([[1], [2], [5], [3, [[43, "Y"]]], [4, [[43, "Y"]]], [6]]);
    expect(a.issues.map((i) => i.kind)).toEqual(["gap", "resent", "resent"]);
    expect(a.summary()[0]).toMatchObject({ gaps: 1, missing: 2, unrecovered: 0 });
  });
  it("closes gaps with GapFill", () => {
    const a = seqs([[1], [5], [2, [[43, "Y"], [123, "Y"], [36, "5"]], "4"], [6]]);
    expect(a.summary()[0]!.unrecovered).toBe(0);
    expect(a.issues.map((i) => i.kind)).toEqual(["gap", "resent"]);
  });
  it("tells duplicates, low numbers and resets apart", () => {
    expect(seqs([[1], [2], [2]]).issues.map((i) => i.kind)).toEqual(["duplicate"]);
    expect(seqs([[1], [2], [3], [1]]).issues.map((i) => i.kind)).toEqual(["too-low"]);
    expect(seqs([[7], [8], [1, [[141, "Y"]], "A"], [2]]).issues.map((i) => i.kind)).toEqual(["reset"]);
    expect(seqs([[7], [20, [[36, "3"]], "4"], [3]]).issues.map((i) => i.kind)).toEqual(["reset"]);
  });
});

describe("order lifecycle", () => {
  const er = (id: string, exec: string, status: string, cum: string, leaves: string, extra: FieldPair[] = []): FieldPair[] => [
    [37, "O1"], [17, id], [150, exec], [39, status], [11, "C1"], [55, "EURUSD"], [54, "1"], [38, "1000000"], [14, cum], [151, leaves], [6, "1.085"], ...extra,
  ];
  const run = (...m: string[]) => {
    const a = new LifecycleAnalyzer();
    scan(m.join(SOH + "\n").replaceAll(SOH + SOH, SOH)).forEach((x) => a.add(x.ordinal, x.fields));
    return a.result();
  };
  const fill = (id: string, qty: string, cum: string, leaves: string, status = "1") => msg("8", er(id, "F", status, cum, leaves, [[32, qty], [31, "1.085"]]), 3);
  const ack = msg("8", er("E1", "0", "0", "0", "1000000"), 2, { time: "20260105-10:00:00.012" });

  it("follows partial fill, cancel and quantities", () => {
    const [o] = run(msg("D", order), ack, fill("E2", "400000", "400000", "600000"), msg("F", [[41, "C1"], [11, "C2"], [55, "EURUSD"], [54, "1"], [60, "20260105-10:00:01"]], 3),
      msg("8", [...er("E3", "4", "4", "400000", "0").map(([t, v]): FieldPair => (t === 11 ? [11, "C2"] : [t, v])), [41, "C1"]], 4));
    expect(o).toMatchObject({ id: "C1", clOrdIds: ["C1", "C2"], orderId: "O1", status: "Canceled", cumQty: "400000", ackMs: 12, issues: [] });
    expect(o!.events.map((e) => e.summary)).toEqual(["New order Buy 1000000 EURUSD @ 1.08500", "New", "Fill 400000 @ 1.085", "Cancel request", "Canceled"]);
  });
  it("does not count a duplicate fill twice", () => {
    const f = fill("E2", "400000", "400000", "600000");
    const [o] = run(msg("D", order), ack, f, f, fill("E4", "600000", "1000000", "0", "2"));
    expect(o!.issues.map((i) => i.code)).toEqual(["DUPLICATE_EXEC"]);
    expect(o).toMatchObject({ status: "Filled", cumQty: "1000000" });
  });
  it("reports overfills, missing reports, reopened orders and silence", () => {
    const codesOf = (...m: string[]) => run(...m)[0]!.issues.map((i) => i.code);
    expect(codesOf(msg("D", order), fill("E2", "1200000", "1200000", "0", "2"))).toEqual(["OVERFILL"]);
    expect(codesOf(msg("D", order), fill("E3", "300000", "700000", "300000"))).toEqual(["CUM_MISMATCH"]);
    expect(codesOf(msg("D", order), fill("E2", "1000000", "1000000", "0", "2"), msg("8", er("E5", "0", "0", "0", "1000000")))).toEqual(["CUM_DECREASED", "REOPENED"]);
    expect(codesOf(msg("D", order))).toEqual(["NO_RESPONSE"]);
    expect(codesOf(fill("E2", "1", "1", "999999"))).toEqual(["ORPHAN_REPORT"]);
  });
});
