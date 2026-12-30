import { expect, it } from "vitest";
import { labelText, checkPrice, Decimal, decode, describeTime, latencyStats, number, parseLevels, parseMeasurements, parseTime, pipValue, sessionConfig, slippage, sweep, testOrders, vwap, frameBytes, type SessionSettings } from "../src/index.ts";
import { dict } from "./helpers.ts";

const d = Decimal.of;
it("reads numbers the way people type them", () => {
  expect(number(" 1,000,000.50 ", "x").toPlain()).toBe("1000000.5");
  for (const bad of ["", "abc", "1,00", "1e5", "1.2.3"]) expect(() => number(bad, "Price")).toThrow("Price is not a number");
  expect(() => number("0", "Size", "positive")).toThrow("more than zero");
});
it("checks prices against a tick size", () => {
  expect(checkPrice(d("1.08503"), d("0.00005"))).toEqual({ onTick: false, down: "1.08500", nearest: "1.08505", up: "1.08505", decimals: 5, ticks: "21700.6" });
  expect(checkPrice(d("100.25"), d("0.25"))).toMatchObject({ onTick: true, down: "100.25", up: "100.25" });
  expect(checkPrice(d("-1.03"), d("0.05"))).toMatchObject({ down: "-1.05", up: "-1.00" });
  expect(checkPrice(d("103"), d("5"))).toMatchObject({ down: "100", nearest: "105", decimals: 0 });
});
it("values a pip", () => {
  expect(pipValue(d(100000), d("0.0001"), d(1))).toEqual({ quote: "10", account: "10" });
  // USDJPY at 150: one pip on 100k is 1000 JPY, about 6.67 USD
  expect(pipValue(d(100000), d("0.01"), d(1).div(d(150), 12))).toEqual({ quote: "1000", account: "6.666667" });
});
it("measures slippage from the trader's side", () => {
  expect(slippage("buy", d("1.0850"), d("1.0852"), d(1000000))).toEqual({ perUnit: "0.0002", bps: "1.8433", amount: "200", result: "worse" });
  expect(slippage("sell", d("1.0850"), d("1.0852"), d(1000000))).toMatchObject({ amount: "-200", result: "better" });
});
it("computes VWAP and sweeps a book", () => {
  expect(vwap(parseLevels("100 10\n101, 30\n\n102.5 @ 20"))).toEqual({ vwap: "101.33333333", quantity: "60", notional: "6080" });
  expect(() => parseLevels("100")).toThrow("Line 1");
  expect(() => vwap([])).toThrow("at least one");
  const book = parseLevels("1.2 100\n1.1 100\n1.3 100");
  expect(sweep(book, d(150), "buy")).toEqual({ filled: "150", average: "1.13333333", worst: "1.2", unfilled: "0" });
  expect(sweep(book, d(500), "sell")).toMatchObject({ filled: "300", worst: "1.1", unfilled: "200" });
  expect(sweep([], d(5), "buy")).toMatchObject({ average: null, unfilled: "5" });
});
it("reports nearest-rank percentiles", () => {
  const s = latencyStats(Array.from({ length: 1000 }, (_, i) => 1000 - i));
  expect(s).toMatchObject({ count: 1000, min: 1, max: 1000, mean: 500.5, percentiles: [[50, 500], [90, 900], [95, 950], [99, 990], [99.9, 999]] });
  expect(latencyStats([7]).percentiles.every(([, v]) => v === 7)).toBe(true);
  expect(parseMeasurements("1.5, 2\n3")).toEqual([1.5, 2, 3]);
  expect(() => parseMeasurements("1 -2")).toThrow('Value 2 ("-2")');
});
it("converts times without losing digits", () => {
  const all = (t: string) => describeTime(parseTime(t).ns);
  expect(all("1700000000")).toEqual({ iso: "2023-11-14T22:13:20.000Z", fix: "20231114-22:13:20.000", s: "1700000000", ms: "1700000000000", us: "1700000000000000", ns: "1700000000000000000" });
  for (const t of ["1700000000123456789", "2023-11-14T22:13:20.123456789Z", "20231114-22:13:20.123456789"]) expect(all(t)).toMatchObject({ ns: "1700000000123456789", fix: "20231114-22:13:20.123456789", ms: "1700000000123" });
  expect(all("2023-11-14T17:13:20-05:00").s).toBe("1700000000");
  expect(all("2023-11-14 22:13:20").s).toBe("1700000000");
  expect(all("2023-11-14").s).toBe("1699920000");
  expect(all("-1.5")).toMatchObject({ iso: "1969-12-31T23:59:58.500Z", s: "-2", ms: "-1500" });
  expect(parseTime("1700000000123").read).toContain("milliseconds");
  expect(parseTime("5", "ms").ns).toBe(5_000_000n);
  for (const bad of ["", "hello", "2023-13-45", "20231114-25:00:00", "99999999999999999999999999"]) expect(() => parseTime(bad)).toThrow();
});
it("writes engine configuration", () => {
  const s: SessionSettings = { engine: "quickfixj", role: "initiator", beginString: "FIX.4.4", senderCompId: "ME", targetCompId: "LP", host: "fix.example.com", port: "9880", heartBtInt: "30", startTime: "17:00", endTime: "16:55", timeZone: "America/New_York", resetOnLogon: true, tls: true };
  expect(sessionConfig(s)).toBe("[DEFAULT]\nConnectionType=initiator\nReconnectInterval=30\nFileStorePath=store\nFileLogPath=log\nStartTime=17:00:00\nEndTime=16:55:00\nTimeZone=America/New_York\nUseDataDictionary=Y\n\n[SESSION]\nBeginString=FIX.4.4\nSenderCompID=ME\nTargetCompID=LP\nHeartBtInt=30\nSocketConnectHost=fix.example.com\nSocketConnectPort=9880\nDataDictionary=FIX44.xml\nResetOnLogon=Y\nSocketUseSSL=Y\n");
  expect(sessionConfig({ ...s, engine: "quickfixgo", role: "acceptor" })).toMatch(/\[DEFAULT\][^[]*SocketAcceptPort=9880/);
  expect(sessionConfig({ ...s, engine: "quickfix" })).toContain("# QuickFIX for C++ reads session times as UTC");
  expect(() => sessionConfig({ ...s, senderCompId: "A\n[SESSION]" })).toThrow("not allowed");
  expect(() => sessionConfig({ ...s, port: "70000" })).toThrow("port");
});
it("generates valid, repeatable orders", () => {
  for (const beginString of ["FIX.4.2", "FIX.4.4"] as const) {
    const o = { beginString, count: 200, seed: 7, symbols: ["AAA", "BBB"], sender: "S", target: "T", startMs: 1_700_000_000_000 };
    const list = testOrders(o);
    expect(list).toEqual(testOrders(o));
    expect(testOrders({ ...o, seed: 8 })).not.toEqual(list);
    for (const m of list) expect(decode(frameBytes(m), dict(beginString)).issues).toEqual([]);
  }
  expect(() => testOrders({ beginString: "FIX.4.4", count: 0, seed: 1, symbols: ["A"], sender: "S", target: "T", startMs: 0 })).toThrow("between 1 and");
});
it("shows readable labels", () => {
  const m = decode(testOrders({ beginString: "FIX.4.4", count: 1, seed: 1, symbols: ["A"], sender: "S", target: "T", startMs: 0 })[0]!.replaceAll("\x01", "|"), dict());
  expect(m.fields.find((f) => f.tag === 35)!.label).toBe("NewOrderSingle");
  expect(["PARTIALLY_FILLED", "NewOrderSingle"].map(labelText)).toEqual(["partially filled", "NewOrderSingle"]);
});
