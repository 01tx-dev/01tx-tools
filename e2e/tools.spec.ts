import { readFile } from "node:fs/promises";
import { expect, test as base, type Locator, type Page } from "@playwright/test";
import { tools } from "../app/src/data";

/** Opens a tool and fails the test on any page error or on any request that could carry what was typed. */
const test = base.extend<{ open: (slug: string) => Promise<Locator> }>({
  open: async ({ page, baseURL }, provide) => {
    const problems: string[] = [];
    page.on("pageerror", (e) => problems.push(e.message));
    page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
    page.on("request", (r) => {
      const u = new URL(r.url());
      if (u.protocol === "blob:" || u.protocol === "data:") return;
      // The logo, the tab icon and Next.js page data are the only addresses with a query.
      const known = !u.search || ["/_next/image", "/icon.png"].includes(u.pathname) || [...u.searchParams.keys()].every((k) => k === "_rsc");
      if (r.method() !== "GET" || u.origin !== baseURL || !known) problems.push(`Unexpected request: ${r.method()} ${r.url()}`);
    });
    await provide(async (slug) => {
      const tool = tools.find((t) => t.slug === slug)!;
      await page.goto(`/#/${slug}`);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(tool.name);
      await expect(page).toHaveTitle(new RegExp(tool.name));
      const box = page.locator("main div.rounded-2xl").first();
      await expect(box.locator("input, textarea, select").first()).toBeVisible();
      return box;
    });
    expect(problems).toEqual([]);
  },
});

const out = (box: Locator, label: string) => box.getByLabel(label, { exact: true });
/** A figure in the result cards. */
const figure = (box: Locator, label: string) => box.locator("dl > div").filter({ has: box.page().locator("dt", { hasText: new RegExp(`^${label.replace(/[()]/g, "\\$&")}$`) }) }).locator("dd").first();
const click = (box: Locator, name: string) => box.getByRole("button", { name, exact: true }).click();
const row = (box: Locator, first: string) => box.locator("tr").filter({ has: box.page().locator("td:first-child", { hasText: new RegExp(`^${first}$`) }) });
async function downloaded(page: Page, action: () => Promise<void>) {
  const waiting = page.waitForEvent("download");
  await action();
  const d = await waiting;
  return { name: d.suggestedFilename(), text: await readFile(await d.path(), "utf8") };
}
/** Written here on purpose, so the tools are not checked with their own code. */
function fix(body: string, begin = "FIX.4.4") {
  const rest = `${body}|`;
  const head = `8=${begin}|9=${Buffer.byteLength(rest)}|${rest}`;
  const sum = [...Buffer.from(head.replaceAll("|", "\x01"))].reduce((a, b) => a + b, 0) % 256;
  return `${head}10=${String(sum).padStart(3, "0")}|`;
}
const HEAD = (type: string, seq: number, from = "ME", to = "YOU") => `35=${type}|49=${from}|56=${to}|34=${seq}|52=20260105-10:00:0${seq % 10}.000`;
const ORDER = fix(`${HEAD("D", 2)}|11=A1|21=1|55=GBPUSD|54=2|60=20260105-10:00:00.000|38=500|40=1`);
const ORDER_NO_TYPE = fix(ORDER.slice(ORDER.indexOf("35="), ORDER.indexOf("|40=1")));

type Check = (box: Locator, page: Page) => Promise<void>;
const checks: Record<string, Check> = {
  "fix-parser": async (box, page) => {
    await box.getByRole("textbox").fill(ORDER);
    await expect(box.getByText("NewOrderSingle").first()).toBeVisible();
    await expect(row(box, "54").locator("td")).toHaveText(["54", "Side", "2", "sell"]);
    await click(box, "Sample");
    await click(box, "Message 2");
    await expect(box.getByText("MarketDataSnapshotFullRefresh").first()).toBeVisible();
    await expect(row(box, "270")).toHaveCount(2);
    const d = await downloaded(page, () => click(box, "Download"));
    expect(d.name).toBe("fix-message.json");
    expect(JSON.parse(d.text).body.NoMDEntries).toHaveLength(2);
    await box.getByRole("textbox").fill("hello");
    await expect(box.getByRole("alert")).toHaveText("No FIX message found. It should start with 8=FIX.");
  },
  "fix-validator": async (box) => {
    await expect(box.getByRole("status")).toHaveText(/errors? found/);
    await expect(box.getByText('Side (54) value "Z" is not defined in FIX.4.4', { exact: true })).toBeVisible();
    await box.getByRole("textbox").fill(ORDER);
    await expect(box.getByRole("status")).toHaveText("Valid FIX.4.4 NewOrderSingle");
    await box.getByRole("textbox").fill(ORDER_NO_TYPE);
    await expect(box.getByRole("status")).toHaveText("1 error found");
    await expect(box.getByText(/^Required .*field OrdType \(40\) is missing$/)).toBeVisible();
  },
  "fix-builder": async (box) => {
    await box.getByLabel("OrderQty", { exact: true }).fill("777");
    await box.getByLabel("Known values of Side", { exact: true }).selectOption("2");
    const text = (await out(box, "FIX message").textContent())!;
    expect(text).toBe(fix(text.slice(text.indexOf("35="), text.indexOf("10=") - 1)));
    expect(text).toContain("|54=2|");
    expect(text).toContain("|38=777|");
    await expect(box.getByText("Valid FIX.4.4 message")).toBeVisible();
    await box.getByLabel("Tag number or field name to add").fill("Account");
    await click(box, "Add field");
    await box.getByLabel("Account", { exact: true }).fill("ACC-1");
    await expect(out(box, "FIX message")).toContainText("|1=ACC-1|");
    await click(box, "Remove OrdType");
    await expect(box.getByText(/^Required .*field OrdType \(40\) is missing$/)).toBeVisible();
    await box.getByLabel("Message type").selectOption("F");
    await expect(box.getByLabel("OrigClOrdID", { exact: true })).toBeVisible();
  },
  "checksum-calculator": async (box) => {
    const right = ORDER.slice(-4, -1);
    const wrong = right === "001" ? "002" : "001";
    await box.getByRole("textbox").fill(ORDER.replace(/10=\d+/, `10=${wrong}`));
    await expect(figure(box, "CheckSum (10)")).toHaveText(right);
    await expect(box.getByText("Does not match")).toBeVisible();
    await expect(out(box, "Corrected message")).toHaveText(ORDER);
    await box.getByRole("textbox").fill(ORDER);
    await expect(box.getByText("Correct", { exact: true })).toBeVisible();
  },
  "body-length-calculator": async (box) => {
    const right = /9=(\d+)/.exec(ORDER)![1];
    await box.getByRole("textbox").fill(ORDER.replace(/\|9=\d+/, "|9=5"));
    await expect(figure(box, "BodyLength (9)")).toHaveText(right);
    await expect(box.getByText("Does not match")).toBeVisible();
    await expect(box.locator("mark")).toHaveText(ORDER.slice(ORDER.indexOf("35="), ORDER.indexOf("10=")));
    await expect(out(box, "Corrected message")).toHaveText(ORDER);
  },
  "soh-converter": async (box, page) => {
    await box.getByRole("textbox").fill(ORDER.replaceAll("|", "^A"));
    await expect(out(box, "Result")).toHaveText(ORDER);
    await expect(box.getByText("Found in the input: ^A")).toBeVisible();
    await box.getByLabel("Convert to").selectOption("\x01");
    const d = await downloaded(page, () => click(box, "Download"));
    expect(d.text).toBe(ORDER.replaceAll("|", "\x01"));
    await box.getByLabel("Convert to").selectOption(";");
    await expect(out(box, "Result")).toHaveText(ORDER.replaceAll("|", ";"));
  },
  "message-comparator": async (box) => {
    await box.getByLabel("First message").fill(ORDER);
    await box.getByLabel("Second message").fill(fix(ORDER.slice(ORDER.indexOf("35="), ORDER.indexOf("|10=")).replace("38=500", "38=900").replace("34=2", "34=3")));
    // Sequence number, length and checksum differ as well, but they always do.
    await expect(box.locator("tbody tr")).toHaveCount(1);
    await expect(box.locator("tbody td")).toHaveText(["38", "OrderQty", "500", "900", "changed"]);
    await box.getByRole("checkbox").check();
    await expect(row(box, "34").locator("td").last()).toHaveText("changed");
    await box.getByLabel("Second message").fill(ORDER);
    await box.getByRole("checkbox").uncheck();
    await expect(box.getByText("No differences.")).toBeVisible();
  },
  "fix-to-json": async (box) => {
    await box.getByRole("textbox").fill(ORDER);
    await expect(out(box, "JSON")).toContainText("GBPUSD");
    const j = JSON.parse((await out(box, "JSON").textContent())!);
    expect(j).toMatchObject({ header: { BeginString: "FIX.4.4", MsgType: "D" }, body: { ClOrdID: "A1", Symbol: "GBPUSD", Side: "2" } });
    await click(box, "Sample");
    await expect(out(box, "JSON")).toContainText("NoMDEntries");
    expect(JSON.parse((await out(box, "JSON").textContent())!).body.NoMDEntries[1]).toMatchObject({ MDEntryType: "1", MDEntryPx: "1.08502" });
  },
  "json-to-fix": async (box) => {
    const fields = { BeginString: "FIX.4.4", MsgType: "D", SenderCompID: "ME", TargetCompID: "YOU", MsgSeqNum: 2, SendingTime: "20260105-10:00:02.000", ClOrdID: "A1", HandlInst: "1", Symbol: "GBPUSD", Side: "2", TransactTime: "20260105-10:00:00.000", OrderQty: 500, OrdType: "1" };
    await box.getByRole("textbox").fill(JSON.stringify(fields));
    await expect(out(box, "FIX message")).toHaveText(ORDER);
    await box.getByRole("textbox").fill("{ broken");
    await expect(box.getByRole("alert")).toHaveText(/^This is not valid JSON/);
  },
  "fix-dictionary": async (box, page) => {
    await expect(row(box, "11").locator("td").nth(2)).toHaveText("Required");
    await box.getByRole("combobox", { name: "Message", exact: true }).selectOption("8");
    await expect(row(box, "150").locator("td").nth(1)).toHaveText("ExecType");
    await box.getByLabel("FIX version").selectOption("FIX.4.0");
    await expect(row(box, "20").locator("td").nth(1)).toHaveText("ExecTransType");
    await expect(row(box, "150")).toHaveCount(0);
    expect((await downloaded(page, () => click(box, "Download"))).text).toMatch(/^FIX\.4\.0 ExecutionReport \(35=8\)/);
  },
  "tag-lookup": async (box) => {
    const search = box.getByLabel("Tag number, name or value");
    await search.fill("54");
    await expect(box.locator("article")).toHaveCount(1);
    await expect(box.locator("article h3")).toContainText("54 Side");
    await expect(box.locator("article dl > div").filter({ hasText: /^2/ })).toHaveText("2sell");
    await search.fill("ordstatus");
    await expect(box.locator("article h3").first()).toContainText("39 OrdStatus");
    await search.fill("6001");
    await expect(box.getByText(/Tags from 5000 to 9999 are user defined/)).toBeVisible();
  },
  "message-types": async (box, page) => {
    const search = box.getByLabel("Search by code or name");
    await search.fill("8");
    await expect(box.locator("tbody td")).toHaveText(["8", "ExecutionReport", "Application"]);
    await search.fill("heartbeat");
    await expect(box.locator("tbody td")).toHaveText(["0", "Heartbeat", "Session"]);
    const d = await downloaded(page, () => click(box, "Download"));
    expect(d).toEqual({ name: "FIX.4.4-message-types.csv", text: "MsgType,Name,Level\n0,Heartbeat,session" });
  },
  "log-analyzer": async (box) => {
    await expect(figure(box, "Messages")).toHaveText("7");
    await expect(figure(box, "Never recovered")).toHaveText("1");
    await expect(figure(box, "Orders")).toHaveText("1");
    await box.getByLabel("Filter messages").fill("39=1");
    await expect(box.getByText("Showing 1 messages")).toBeVisible();
    // A file goes the same way. It has a gap at 2 and 3.
    const log = [1, 4, 5].map((n) => `10:00:0${n} INFO ${fix(HEAD("0", n))}`).join("\n");
    await box.locator("input[type=file]").setInputFiles({ name: "my.log", mimeType: "text/plain", buffer: Buffer.from(log) });
    await expect(box.getByText("my.log")).toBeVisible();
    await expect(figure(box, "Messages")).toHaveText("3");
    await expect(figure(box, "Never recovered")).toHaveText("2");
    await click(box, "Close file");
    await expect(figure(box, "Messages")).toHaveText("7");
  },
  "sequence-gap-analyzer": async (box, page) => {
    await box.getByRole("textbox").fill([1, 2, 5, 6].map((n) => fix(HEAD("0", n))).join("\n"));
    await expect(box.locator("tbody td")).toHaveText([/ME.*YOU/, "4", "1", "6", "1", "2"]);
    const d = await downloaded(page, () => click(box, "Download report"));
    expect(d.text.split("\n")[1]).toMatch(/^3,"ME.*YOU",\w+,3,5,/);
    await box.getByRole("textbox").fill([1, 2, 3].map((n) => fix(HEAD("0", n))).join("\n"));
    await expect(box.getByText("Every sequence is complete.")).toBeVisible();
  },
  "order-lifecycle": async (box, page) => {
    await expect(box.locator("summary")).toContainText("Canceled");
    await expect(box.locator("summary")).toContainText("filled 400000 at 1.085");
    await expect(box.locator("details li")).toHaveCount(5);
    const orders = JSON.parse((await downloaded(page, () => click(box, "Download as JSON"))).text);
    expect(orders[0]).toMatchObject({ status: "Canceled", cumQty: "400000" });
    const exec = (seq: number, id: string, status: string, qty: number, cum: number, left: number) => fix(`${HEAD("8", seq, "YOU", "ME")}|37=O1|11=A1|17=${id}|150=F|39=${status}|55=GBPUSD|54=2|38=500|32=${qty}|31=1.25|151=${left}|14=${cum}|6=1.25`);
    await box.getByRole("textbox").fill([ORDER, exec(1, "E1", "1", 200, 200, 300), exec(2, "E2", "2", 300, 500, 0)].join("\n"));
    await expect(box.locator("summary")).toContainText("Filled");
    await expect(box.locator("summary")).not.toContainText("finding");
    // The report claims 400, but the fills add up to 500.
    await box.getByRole("textbox").fill([ORDER, exec(1, "E1", "1", 200, 200, 300), exec(2, "E2", "1", 300, 400, 100)].join("\n"));
    await expect(box.locator("summary")).toContainText(/finding/);
  },
  "session-config-generator": async (box, page) => {
    await box.getByLabel("SenderCompID").fill("DESK7");
    await box.getByLabel("Port").fill("12345");
    await expect(out(box, "Settings file")).toContainText("SenderCompID=DESK7");
    await expect(out(box, "Settings file")).toContainText("SocketConnectPort=12345");
    await box.getByLabel("Role").selectOption("acceptor");
    await expect(out(box, "Settings file")).toContainText("SocketAcceptPort=12345");
    await expect(box.getByLabel("Host")).toHaveCount(0);
    expect((await downloaded(page, () => click(box, "Download"))).name).toBe("session.cfg");
    await box.getByLabel("SenderCompID").fill("");
    await expect(box.getByRole("alert")).toBeVisible();
  },
  "test-data-generator": async (box) => {
    await box.getByLabel("Number of orders").fill("7");
    await box.getByLabel("Symbols").fill("ZZZ");
    const text = async () => (await out(box, "Orders").textContent())!;
    await expect.poll(async () => (await text()).split("\n").length).toBe(7);
    const first = await text();
    for (const m of first.split("\n")) {
      expect(m).toBe(fix(m.slice(m.indexOf("35="), m.indexOf("10=") - 1)));
      expect(m).toContain("|55=ZZZ|");
    }
    await box.getByLabel("Seed").fill("2");
    await expect.poll(text).not.toBe(first);
    await box.getByLabel("Seed").fill("1");
    await expect.poll(text).toBe(first);
    await box.getByLabel("Seed").fill("x");
    await expect(box.getByRole("alert")).toHaveText("The seed must be a whole number");
  },
  "timestamp-converter": async (box) => {
    const ms = Date.UTC(2026, 6, 4, 12, 30, 15, 250);
    const time = box.getByLabel("Time", { exact: true });
    await time.fill(String(ms));
    await expect(figure(box, "FIX UTCTimestamp")).toHaveText("20260704-12:30:15.250");
    await expect(figure(box, "Nanoseconds")).toHaveText(`${ms}000000`);
    await time.fill("20260704-12:30:15.250");
    await expect(figure(box, "Milliseconds")).toHaveText(String(ms));
    await time.fill("not a time");
    await expect(box.getByRole("alert")).toBeVisible();
  },
  "price-precision": async (box) => {
    await box.getByLabel("Price").fill("100.13");
    await box.getByLabel("Tick size").fill("0.25");
    await expect(figure(box, "On tick")).toHaveText("No");
    await expect(figure(box, "Rounded down")).toHaveText("100.00");
    await expect(figure(box, "Nearest")).toHaveText("100.25");
    await expect(figure(box, "Rounded up")).toHaveText("100.25");
    await box.getByLabel("Tick size").fill("0");
    await expect(box.getByRole("alert")).toBeVisible();
  },
  "pip-value": async (box) => {
    await box.getByLabel(/^Quantity/).fill("250,000");
    await box.getByLabel(/^Pip size/).fill("0.01");
    await box.getByLabel(/^Quote to account rate/).fill("0.0064");
    await expect(figure(box, "Pip value, quote currency")).toHaveText(/^2500(\.0+)?$/);
    await expect(figure(box, "Pip value, account currency")).toHaveText(/^16(\.0+)?$/);
    await expect(figure(box, "Ten pips, account currency")).toHaveText(/^160(\.0+)?$/);
  },
  slippage: async (box) => {
    await box.getByLabel("Expected price").fill("200");
    await box.getByLabel("Executed price").fill("200.5");
    await box.getByLabel("Quantity").fill("1,000");
    await expect(figure(box, "Per unit")).toHaveText(/^0\.50*$/);
    await expect(figure(box, "Basis points")).toHaveText(/^25(\.0+)?$/);
    await expect(figure(box, "Total, quote currency")).toHaveText(/^500(\.0+)?$/);
    await expect(box.getByText("Worse than expected")).toBeVisible();
    await box.getByLabel("Side").selectOption("sell");
    await expect(box.getByText("Better than expected")).toBeVisible();
  },
  vwap: async (box) => {
    await box.getByRole("textbox").fill("10 100\n20 300");
    await expect(figure(box, "VWAP")).toHaveText(/^17\.50*$/);
    await expect(figure(box, "Total size")).toHaveText("400");
    await expect(figure(box, "Notional")).toHaveText(/^7000(\.0+)?$/);
    await box.getByRole("textbox").fill("10 abc");
    await expect(box.getByRole("alert")).toBeVisible();
  },
  "order-book": async (box) => {
    await box.getByLabel("Bids: price then size").fill("99 100\n98 100");
    await box.getByLabel("Asks: price then size").fill("101 100\n103 100");
    await box.getByLabel("Order size").fill("200");
    await expect(figure(box, "Spread")).toHaveText("2");
    await expect(figure(box, "Average price to buy")).toHaveText(/^102(\.0+)?$/);
    await expect(figure(box, "Average price to sell")).toHaveText(/^98\.50*$/);
    await box.getByLabel("Order size").fill("250");
    await expect(box.getByText("50 cannot be filled")).toHaveCount(2);
    await box.getByLabel("Bids: price then size").fill("102 100");
    await expect(box.getByText("The book is crossed")).toBeVisible();
  },
  "latency-percentiles": async (box) => {
    await box.getByRole("textbox").fill(Array.from({ length: 100 }, (_, i) => i + 1).join(" "));
    await expect(figure(box, "p50")).toHaveText("50");
    await expect(figure(box, "p99")).toHaveText("99");
    await expect(figure(box, "Maximum")).toHaveText("100");
    await expect(figure(box, "Mean")).toHaveText("50.5");
    await expect(box.getByRole("img", { name: /^Histogram of 100/ })).toBeVisible();
    await box.getByRole("textbox").fill("fast");
    await expect(box.getByRole("alert")).toBeVisible();
  },
};

test("every tool has a check, and the overview links to all of them", async ({ page }) => {
  expect(Object.keys(checks).sort()).toEqual(tools.map((t) => t.slug).sort());
  expect(tools).toHaveLength(24);
  await page.goto("/");
  for (const t of tools) await expect(page.locator(`main a[href="#/${t.slug}"]`).first()).toContainText(t.name);
});

for (const { slug, name, group } of tools) {
  test.describe(name, () => {
    test("gives the right answers", async ({ open, page }) => {
      await checks[slug](await open(slug), page);
    });

    test("Sample, Reset and Copy work, and it fits a phone", async ({ open, page }) => {
      await page.setViewportSize({ width: 375, height: 812 });
      const box = await open(slug);
      const text = () => box.innerText();
      const before = await box.locator("input, textarea").evaluateAll((l) => l.map((e) => (e as HTMLInputElement).value));
      const sample = box.getByRole("button", { name: "Sample", exact: true }).first();
      const reset = box.getByRole("button", { name: "Reset", exact: true }).first();
      if (await sample.count()) {
        await sample.click();
        // Logs are read in a worker, so the result comes a moment later.
        if (slug !== "session-config-generator" && group === "logs") await expect(box.locator("table, details").first()).toBeVisible();
        const full = await text();
        if (await reset.isEnabled()) await reset.click();
        await expect.poll(text).not.toBe(full);
        await sample.click();
        await expect.poll(text).toBe(full);
      } else if (slug === "fix-dictionary") {
        const message = box.getByRole("combobox", { name: "Message", exact: true });
        await message.selectOption("8");
        await reset.click();
        await expect(message).toHaveValue("D");
      } else {
        await box.locator("input:not([type=file])").first().fill("3");
        await reset.click();
        expect(await box.locator("input, textarea").evaluateAll((l) => l.map((e) => (e as HTMLInputElement).value))).toEqual(before);
      }
      const copy = box.getByRole("button", { name: "Copy", exact: true }).first();
      if (await copy.count()) {
        await copy.click();
        await expect(box.getByText("Copied").first()).toBeVisible();
        expect((await page.evaluate(() => navigator.clipboard.readText())).length).toBeGreaterThan(5);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    });
  });
}
