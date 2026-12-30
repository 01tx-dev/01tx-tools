import type { RawField } from "./codec.ts";
import { Decimal } from "./decimal.ts";
import { elapsedMs, getField } from "./log.ts";

export interface LifecycleEvent {
  ordinal: number;
  time?: string;
  msgType: string;
  /** Short plain description, e.g. "Fill 400000 @ 1.08500". */
  summary: string;
  clOrdId?: string;
  status?: string;
  lastQty?: string;
  lastPx?: string;
  cumQty?: string;
  leavesQty?: string;
}
export interface LifecycleIssue {
  severity: "error" | "warning";
  code: "OVERFILL" | "DUPLICATE_EXEC" | "CUM_MISMATCH" | "QTY_MISMATCH" | "REOPENED" | "NO_RESPONSE" | "ORPHAN_REPORT" | "CUM_DECREASED";
  message: string;
  ordinal: number;
}
export interface OrderLifecycle {
  /** First ClOrdID of the order. Cancel and replace requests are chained to it. */
  id: string;
  clOrdIds: string[];
  orderId?: string;
  symbol?: string;
  side?: string;
  ordType?: string;
  orderQty?: string;
  price?: string;
  status: string;
  cumQty: string;
  avgPx?: string;
  events: LifecycleEvent[];
  issues: LifecycleIssue[];
  /** From the order to its first ExecutionReport, by SendingTime. */
  ackMs?: number;
}

const STATUS: Record<string, string> = {
  "0": "New", "1": "Partially filled", "2": "Filled", "3": "Done for day", "4": "Canceled", "5": "Replaced", "6": "Pending cancel", "7": "Stopped",
  "8": "Rejected", "9": "Suspended", A: "Pending new", B: "Calculated", C: "Expired", D: "Accepted for bidding", E: "Pending replace",
};
const TERMINAL = new Set(["2", "3", "4", "8", "C"]);
export const orderStatusName = (code: string): string => STATUS[code] ?? code;
const SIDE: Record<string, string> = { "1": "Buy", "2": "Sell", "5": "Sell short" };

interface State extends OrderLifecycle {
  statusCode: string;
  cum: Decimal;
  filled: Decimal;
  notional: Decimal;
  execIds: Set<string>;
  pending: Map<string, { ordinal: number; what: string }>;
  sentAt?: string;
  sawStart: boolean;
}

/** Rebuilds orders from FIX messages and checks quantity rules as it goes. Bad events are reported, never dropped. */
export class LifecycleAnalyzer {
  private readonly orders = new Set<State>();
  private readonly byClOrdId = new Map<string, State>();
  private readonly byOrderId = new Map<string, State>();
  private readonly maxOrders: number;
  truncated = false;
  constructor(maxOrders = 50_000) {
    this.maxOrders = maxOrders;
  }

  add(ordinal: number, fields: readonly RawField[]): void {
    const get = (t: number) => getField(fields, t);
    const type = get(35);
    if (type === undefined || !["D", "F", "G", "8", "9", "3", "j"].includes(type) || get(43) === "Y") return;
    const cl = get(11);
    const orig = get(41);
    const time = get(52);

    if (type === "3" || type === "j") {
      const ref = type === "j" ? get(379) : undefined;
      const o = ref ? this.byClOrdId.get(ref) : undefined;
      if (o && ref) {
        o.pending.delete(ref);
        this.event(o, { ordinal, msgType: type, clOrdId: ref, summary: `Business reject: ${get(58) ?? "no reason given"}`, ...(time && { time }) });
      }
      return;
    }

    let o = (cl && this.byClOrdId.get(cl)) || (orig && this.byClOrdId.get(orig)) || (get(37) && this.byOrderId.get(get(37)!)) || undefined;
    if (!o) {
      if (this.orders.size >= this.maxOrders) {
        this.truncated = true;
        return;
      }
      const id = cl ?? get(37) ?? `#${ordinal}`;
      o = {
        id, clOrdIds: [], status: "Sent", statusCode: "", cumQty: "0", events: [], issues: [], cum: Decimal.ZERO, filled: Decimal.ZERO,
        notional: Decimal.ZERO, execIds: new Set(), pending: new Map(), sawStart: type === "D",
      };
      this.orders.add(o);
      if (type === "8") o.issues.push({ severity: "warning", code: "ORPHAN_REPORT", ordinal, message: "Execution report without a matching order in this data" });
    }
    if (cl && !this.byClOrdId.has(cl)) {
      this.byClOrdId.set(cl, o);
      o.clOrdIds.push(cl);
    }
    const base = { ordinal, msgType: type, ...(time && { time }), ...(cl && { clOrdId: cl }) };

    if (type === "D" || type === "G" || type === "F") {
      const verb = type === "D" ? "New order" : type === "G" ? "Replace request" : "Cancel request";
      if (type === "D") {
        o.sentAt = time;
        this.describe(o, get);
      }
      const px = get(44);
      const detail = type === "F" ? "" : ` ${SIDE[get(54) ?? ""] ?? ""} ${get(38) ?? ""} ${get(55) ?? ""}${px ? ` @ ${px}` : ""}`;
      this.event(o, { ...base, summary: (verb + detail).replace(/ +/g, " ").trim() });
      if (cl) o.pending.set(cl, { ordinal, what: verb });
      return;
    }
    if (type === "9") {
      if (cl) o.pending.delete(cl);
      this.event(o, { ...base, summary: `Cancel or replace rejected: ${get(58) ?? "no reason given"}`, ...(get(39) && { status: orderStatusName(get(39)!) }) });
      return;
    }

    // ExecutionReport
    if (cl) o.pending.delete(cl);
    const orderId = get(37);
    if (orderId && orderId !== "NONE" && !o.orderId) {
      o.orderId = orderId;
      this.byOrderId.set(orderId, o);
    }
    if (o.ackMs === undefined && o.sentAt) {
      const ms = elapsedMs(o.sentAt, time);
      if (ms !== null) o.ackMs = ms;
    }
    if (!o.symbol) this.describe(o, get);
    const status = get(39) ?? "";
    const execType = get(150);
    const execId = get(17);
    const trans = get(20);
    const lastQty = Decimal.tryParse(get(32) ?? "") ?? Decimal.ZERO;
    const lastPx = Decimal.tryParse(get(31) ?? "");
    const cum = Decimal.tryParse(get(14) ?? "");
    const leaves = Decimal.tryParse(get(151) ?? "");
    const issue = (severity: "error" | "warning", code: LifecycleIssue["code"], message: string) => o.issues.push({ severity, code, message, ordinal });
    // FIX 4.3+ marks trades with ExecType F; 4.2 uses 1 and 2. ExecTransType 3 is a status reply.
    const isFill = (execType === "F" || execType === "1" || execType === "2") && trans !== "3" && trans !== "1" && lastQty.sign() > 0;
    const amended = execType === "G" || execType === "H" || trans === "1" || trans === "2";
    const duplicate = !!execId && execId !== "0" && o.execIds.has(execId);
    if (execId) o.execIds.add(execId);

    const text =
      isFill ? `${duplicate ? "Duplicate fill" : "Fill"} ${lastQty.toPlain()} @ ${lastPx ?? "?"}`
      : amended ? "Trade corrected or canceled"
      : execType === "I" || trans === "3" ? `Status: ${orderStatusName(status)}`
      : status === "8" ? `Rejected: ${get(58) ?? "no reason given"}`
      : execType === "5" ? `Replaced: ${get(38) ?? "?"}${get(44) ? ` @ ${get(44)}` : ""}`
      : orderStatusName(execType ?? status);
    this.event(o, {
      ...base, summary: text, status: orderStatusName(status),
      ...(isFill && { lastQty: lastQty.toPlain(), ...(lastPx && { lastPx: lastPx.toString() }) }),
      ...(cum && { cumQty: cum.toPlain() }), ...(leaves && { leavesQty: leaves.toPlain() }),
    });
    if (duplicate) {
      if (isFill) issue("error", "DUPLICATE_EXEC", `ExecID ${execId} was already reported; the fill is not counted again`);
      return;
    }
    if (execType === "I" || trans === "3") return;

    if (execType === "5") this.describe(o, get, true);
    if (isFill) {
      o.filled = o.filled.add(lastQty);
      if (lastPx) o.notional = o.notional.add(lastQty.mul(lastPx));
    }
    const qty = Decimal.tryParse(get(38) ?? o.orderQty ?? "");
    if (cum) {
      if (qty && cum.gt(qty)) issue("error", "OVERFILL", `CumQty ${cum.toPlain()} is greater than OrderQty ${qty.toPlain()}`);
      if (cum.lt(o.cum) && !amended) issue("error", "CUM_DECREASED", `CumQty went down from ${o.cum.toPlain()} to ${cum.toPlain()}`);
      if (isFill && o.sawStart && !amended && !cum.eq(o.filled)) {
        issue("error", "CUM_MISMATCH", `CumQty ${cum.toPlain()} does not match the fills seen so far (${o.filled.toPlain()}); a report may be missing`);
        o.filled = cum;
      }
      if (qty && leaves && !TERMINAL.has(status) && !cum.add(leaves).eq(qty)) issue("warning", "QTY_MISMATCH", `CumQty ${cum.toPlain()} + LeavesQty ${leaves.toPlain()} does not equal OrderQty ${qty.toPlain()}`);
      o.cum = cum;
      o.cumQty = cum.toPlain();
    }
    if (TERMINAL.has(o.statusCode) && !TERMINAL.has(status) && status !== "" && !amended) issue("error", "REOPENED", `Order went from ${orderStatusName(o.statusCode)} back to ${orderStatusName(status)}`);
    if (status) {
      o.statusCode = status;
      o.status = orderStatusName(status);
    }
    const avg = get(6);
    if (avg && Decimal.tryParse(avg) && !o.cum.isZero()) o.avgPx = avg;
  }

  private describe(o: State, get: (t: number) => string | undefined, overwrite = false): void {
    const set = (key: "symbol" | "side" | "ordType" | "orderQty" | "price", v: string | undefined) => {
      if (v !== undefined && (overwrite || o[key] === undefined)) o[key] = v;
    };
    set("symbol", get(55));
    set("side", SIDE[get(54) ?? ""] ?? get(54));
    set("ordType", get(40));
    set("orderQty", get(38));
    set("price", get(44));
  }
  private event(o: State, e: LifecycleEvent): void {
    o.events.push(e);
  }

  result(): OrderLifecycle[] {
    return [...this.orders].map(({ statusCode: _s, cum: _c, filled: _f, notional: _n, execIds: _e, pending, sentAt: _t, sawStart: _w, issues, ...o }) => ({
      ...o,
      issues: [
        ...issues,
        ...[...pending.entries()].map(([id, p]): LifecycleIssue => ({ severity: "warning", code: "NO_RESPONSE", ordinal: p.ordinal, message: `${p.what} ${id} has no response in this data` })),
      ],
    }));
  }
}
