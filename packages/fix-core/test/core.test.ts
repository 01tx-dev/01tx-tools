import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  compare, computeBodyLength, computeChecksum, Decimal, decode, detectDelimiter, DICTIONARY_VERSIONS, encode, FixJsonError, frame, frameBytes, fromJson, maskMessage, repair, SOH, toByteString, toJson, withDelimiter,
} from "../src/index.ts";
import { dict, msg, order } from "./helpers.ts";

// Widely published FIX 4.2 sample: an external check on length and checksum.
const GOLDEN = "8=FIX.4.2|9=178|35=8|49=PHLX|56=PERS|52=20071123-05:30:00.000|11=ATOMNOCCC9990900|20=3|150=E|39=E|55=MSFT|167=CS|54=1|38=15|40=2|44=15|58=PHLX EQUITY TESTING|59=0|47=C|32=0|31=0|151=15|14=0|6=0|10=128|";
const codes = (text: string, v: Parameters<typeof dict>[0] = "FIX.4.4") => decode(text, dict(v)).issues.filter((i) => i.severity === "error").map((i) => `${i.code}:${i.tag ?? ""}`);

describe("Decimal", () => {
  it("is exact where floats are not", () => {
    expect(Decimal.of("0.1").add(Decimal.of("0.2")).toString()).toBe("0.3");
    expect(Decimal.of("1.08500").toString()).toBe("1.08500");
    expect(Decimal.of("-0.005").round(2).toString()).toBe("-0.01");
    expect(Decimal.of("10").div(Decimal.of("3"), 4).toString()).toBe("3.3333");
    expect(Decimal.of("1.08507").toStep(Decimal.of("0.00005"), "down").toString()).toBe("1.08505");
    expect(Decimal.of("400000.00").toPlain()).toBe("400000");
    expect(Decimal.of("100").toPlain()).toBe("100");
  });
  it("refuses fractional numbers and bad text", () => {
    expect(() => Decimal.of(0.1)).toThrow();
    for (const bad of ["", ".", "1e5", "1,000", "abc", "--1"]) expect(Decimal.tryParse(bad)).toBeNull();
  });
  it("satisfies arithmetic laws", async () => {
    const d = fc.tuple(fc.bigInt({ min: -(10n ** 18n), max: 10n ** 18n }), fc.integer({ min: 0, max: 8 })).map(([u, s]) => Decimal.fromUnits(u, s));
    await fc.assert(fc.property(d, d, d, (a, b, c) => a.add(b).sub(b).eq(a) && a.mul(b.add(c)).eq(a.mul(b).add(a.mul(c))) && Decimal.of(a.toString()).eq(a) && a.cmp(b) === -b.cmp(a) + 0));
  });
});

describe("codec", () => {
  it("agrees with a published sample", () => {
    const f = frame(GOLDEN);
    expect(computeBodyLength(f.bytes)).toBe(178);
    expect(computeChecksum(f.bytes)).toBe("128");
    expect(withDelimiter(repair(GOLDEN), "|")).toBe(GOLDEN);
  });
  it.each([SOH, "|", "^A", "<SOH>", "\\x01", ";", "\\u0001"])("detects delimiter %j", (d) => {
    const text = GOLDEN.split("|").join(d);
    expect(detectDelimiter(text)).toBe(d);
    expect(frame(text).bytes).toBe(frame(GOLDEN).bytes);
  });
  it("counts bytes, not characters", () => {
    const m = encode("FIX.4.4", [[35, "B"], [58, toByteString("Zürich")]]);
    expect(m).toContain("9=16" + SOH);
    expect(decode(frameBytes(m), null).fields.at(-2)!.value).toBe("Zürich");
  });
  it("keeps SOH inside length-prefixed data", () => {
    const m = encode("FIX.4.4", [[35, "A"], [95, "5"], [96, `a${SOH}b=c`], [98, "0"]]);
    expect(frame(m).fields.map((f) => f.tag)).toEqual([8, 9, 35, 95, 96, 98, 10]);
  });
  it("round-trips any fields", async () => {
    const value = fc.string({ minLength: 1, maxLength: 20 }).filter((s) => !/[\x00-\x1f]/.test(s)).map(toByteString);
    await fc.assert(fc.property(fc.array(fc.tuple(fc.integer({ min: 5000, max: 9999 }), value), { maxLength: 20 }), (pairs) => {
      const m = encode("FIX.4.4", [[35, "D"], ...pairs]);
      const f = frame(m);
      expect(f.fields.slice(3, -1).map((x) => [x.tag, x.value])).toEqual(pairs);
      expect(f.fields.at(-1)!.value).toBe(computeChecksum(f.bytes));
      expect(Number(f.fields[1]!.value)).toBe(computeBodyLength(f.bytes));
    }));
  });
  it("never throws on junk", async () => {
    const d = dict();
    await fc.assert(fc.property(fc.oneof(fc.string(), fc.string().map((s) => `8=FIX.4.4|9=5|35=W|268=2|${s}|10=000|`), fc.array(fc.tuple(fc.integer({ min: 1, max: 1000 }), fc.string({ maxLength: 5 }))).map((a) => "8=FIX.4.4|9=1|35=8|" + a.map(([t, v]) => `${t}=${v}`).join("|"))), (s) => {
      expect(decode(s, d).issues).toBeInstanceOf(Array);
    }), { numRuns: 500 });
  });
});

describe("dictionaries", () => {
  it.each(DICTIONARY_VERSIONS)("%s resolves every message", (v) => {
    const d = dict(v);
    for (const m of d.allMessages()) expect(d.message(m.msgType)!.name).toBe(m.name);
    expect(d.field(35)!.name).toBe("MsgType");
    expect(d.messagesUsing(11).map((m) => m.msgType)).toContain("D");
  });
  it("supports custom tags", () => {
    const text = msg("D", [...order, [9001, "X"]]);
    expect(decode(text, dict()).issues.map((i) => i.code)).toContain("USER_DEFINED_TAG");
    const custom = dict().extend({ fields: [{ tag: 9001, name: "DeskCode", type: "STRING", enums: { X: "FX_DESK" }, messages: ["D"], required: true }] });
    const ok = decode(text, custom);
    expect(ok.issues).toEqual([]);
    expect(ok.fields.find((f) => f.tag === 9001)).toMatchObject({ name: "DeskCode", label: "FX_DESK" });
    expect(decode(msg("D", order), custom).issues.map((i) => i.message)).toEqual(["Required NewOrderSingle field DeskCode (9001) is missing"]);
  });
});

describe("validation", () => {
  it("accepts a correct order", () => expect(decode(msg("D", order), dict()).issues).toEqual([]));
  it("reports checksum and length", () => {
    const good = withDelimiter(msg("D", order), "|");
    expect(codes(good.replace(/10=\d+/, "10=999"))).toEqual(["CHECKSUM:10"]);
    expect(codes(good.replace(/9=\d+/, "9=7"))).toEqual(["BODY_LENGTH:9", "CHECKSUM:10"]);
  });
  it.each<[string, [number, string][], string[]]>([
    ["missing required", order.filter(([t]) => t !== 11), ["MISSING_REQUIRED:11"]],
    ["bad enum", order.map(([t, v]) => (t === 54 ? [t, "Z"] : [t, v])), ["BAD_ENUM:54"]],
    ["bad price", order.map(([t, v]) => (t === 44 ? [t, "1.0x"] : [t, v])), ["BAD_FORMAT:44"]],
    ["bad time", order.map(([t, v]) => (t === 60 ? [t, "20260230-10:00:00"] : [t, v])), ["BAD_FORMAT:60"]],
    ["empty value", order.map(([t, v]) => (t === 55 ? [t, ""] : [t, v])), ["EMPTY_VALUE:55"]],
    ["wrong message", [...order, [150, "0"]], ["TAG_NOT_ALLOWED:150"]],
    ["unknown tag", [...order, [4999, "0"]], ["UNKNOWN_TAG:4999"]],
    ["duplicate", [...order, [55, "GBPUSD"]], ["DUPLICATE_TAG:55"]],
    ["late header", [...order, [50, "X"]], ["FIELD_ORDER:50"]],
  ])("finds %s", (_n, body, want) => expect(codes(msg("D", body))).toEqual(want));
  it("flags malformed fields and unknown message types", () => {
    expect(codes("8=FIX.4.4|9=5|35=ZZZ|foo|10=000|")).toEqual(expect.arrayContaining(["MALFORMED_FIELD:", "UNKNOWN_MSGTYPE:35"]));
  });
  it("applies order rules as warnings", () => {
    const d = decode(msg("D", order.filter(([t]) => t !== 44)), dict());
    expect(d.valid).toBe(true);
    expect(d.issues.map((i) => i.tag)).toEqual([44]);
  });
});

describe("repeating groups", () => {
  const md = (n: string, entries: [number, string][]) => msg("W", [[262, "R1"], [55, "EURUSD"], [268, n], ...entries]);
  const bid: [number, string][] = [[269, "0"], [270, "1.0850"], [271, "1000000"]];
  const ask: [number, string][] = [[269, "1"], [270, "1.0852"], [271, "2000000"]];
  it("nests entries", () => {
    const d = decode(md("2", [...bid, ...ask]), dict());
    expect(d.issues).toEqual([]);
    expect(d.fields.find((f) => f.tag === 268)!.instances!.map((i) => i.map((f) => f.value))).toEqual([["0", "1.0850", "1000000"], ["1", "1.0852", "2000000"]]);
  });
  it("finds count and order problems", () => {
    expect(codes(md("3", [...bid, ...ask]))).toEqual(["GROUP_COUNT:268"]);
    expect(codes(md("1", [[270, "1.1"], [269, "0"]]))).toContain("GROUP_ORDER:270");
    expect(codes(md("1", [...bid, [270, "1.1"]]))).toContain("DUPLICATE_TAG:270");
  });
  it("handles nested groups", () => {
    const d = decode(msg("D", [...order.slice(0, 1), [453, "2"], [448, "A"], [447, "D"], [452, "1"], [802, "2"], [523, "s1"], [803, "1"], [523, "s2"], [803, "2"], [448, "B"], [447, "D"], [452, "3"], ...order.slice(1)]), dict());
    expect(d.issues).toEqual([]);
    const parties = d.fields.find((f) => f.tag === 453)!.instances!;
    expect(parties).toHaveLength(2);
    expect(parties[0]!.at(-1)!.instances).toHaveLength(2);
  });
});

describe("json", () => {
  it("round-trips a message with groups", () => {
    const m = msg("D", [[11, "C1"], [453, "1"], [448, "A"], [447, "D"], [452, "1"], ...order.slice(1)]);
    const json = toJson(decode(m, dict()));
    expect(json.body.NoPartyIDs).toEqual([{ PartyID: "A", PartyIDSource: "D", PartyRole: "1" }]);
    expect(fromJson(JSON.parse(JSON.stringify(json)), dict())).toBe(m.replace("49=CLIENT\x0156=LP\x0134=1", "49=CLIENT\x0156=LP\x0134=1"));
  });
  it("accepts tag numbers and orders group entries", () => {
    const m = withDelimiter(fromJson({ "35": "V", MDReqID: "1", "263": 1, MarketDepth: 0, NoMDEntryTypes: [{ MDEntryType: "0" }], NoRelatedSym: [{ Symbol: "EURUSD" }] }, dict()), "|");
    expect(m).toContain("|267=1|269=0|146=1|55=EURUSD|10=");
  });
  it("explains bad input", () => {
    for (const bad of [null, {}, { MsgType: "D", Nope: "1" }, { MsgType: "D", ClOrdID: "a\x01b" }, { MsgType: "D", ClOrdID: [{ a: 1 }] }]) expect(() => fromJson(bad, dict())).toThrow(FixJsonError);
  });
});

describe("compare and mask", () => {
  it("diffs by tag and occurrence", () => {
    const a = msg("D", order), b = msg("D", [...order.filter(([t]) => t !== 44), [59, "0"]]);
    expect(compare(a, b, dict()).filter((d) => d.status !== "same" && ![9, 10].includes(d.tag))).toEqual([
      { tag: 44, occurrence: 1, name: "Price", left: "1.08500", status: "removed" }, { tag: 59, occurrence: 1, name: "TimeInForce", right: "0", status: "added" },
    ]);
  });
  it("masks credentials and keeps the message valid", () => {
    const m = msg("A", [[98, "0"], [108, "30"], [553, "trader01"], [554, "hunter2"]]);
    const masked = maskMessage(m);
    expect(masked).not.toMatch(/hunter2|trader01/);
    expect(masked).toContain("553=****er01");
    expect(decode(masked, dict()).valid).toBe(true);
  });
});
