import "./index.css";
import { lazy, StrictMode, Suspense, useEffect, useState, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { getTool, toolGroups, tools } from "./data";

const messages = () => import("./tools/messages");
const reference = () => import("./tools/reference");
const logs = () => import("./tools/logs");
const calculators = () => import("./tools/calculators");
const load = (get: () => Promise<ComponentType>) => lazy(() => get().then((c) => ({ default: c })));

const runners: Record<string, ComponentType> = {
  "fix-parser": load(() => messages().then((m) => m.Parser)),
  "fix-validator": load(() => messages().then((m) => m.Validator)),
  "fix-builder": load(() => messages().then((m) => m.Builder)),
  "checksum-calculator": load(() => messages().then((m) => m.Checksum)),
  "body-length-calculator": load(() => messages().then((m) => m.BodyLength)),
  "soh-converter": load(() => messages().then((m) => m.SohConverter)),
  "message-comparator": load(() => messages().then((m) => m.Comparator)),
  "fix-to-json": load(() => messages().then((m) => m.FixToJson)),
  "json-to-fix": load(() => messages().then((m) => m.JsonToFix)),
  "fix-dictionary": load(() => reference().then((m) => m.DictionaryExplorer)),
  "tag-lookup": load(() => reference().then((m) => m.TagLookup)),
  "message-types": load(() => reference().then((m) => m.MessageTypes)),
  "log-analyzer": load(() => logs().then((m) => m.LogAnalyzer)),
  "sequence-gap-analyzer": load(() => logs().then((m) => m.SequenceGaps)),
  "order-lifecycle": load(() => logs().then((m) => m.OrderTimeline)),
  "session-config-generator": load(() => calculators().then((m) => m.SessionConfig)),
  "test-data-generator": load(() => calculators().then((m) => m.TestData)),
  "timestamp-converter": load(() => calculators().then((m) => m.Timestamp)),
  "price-precision": load(() => calculators().then((m) => m.PricePrecision)),
  "pip-value": load(() => calculators().then((m) => m.PipValue)),
  slippage: load(() => calculators().then((m) => m.SlippageTool)),
  vwap: load(() => calculators().then((m) => m.VwapTool)),
  "order-book": load(() => calculators().then((m) => m.OrderBook)),
  "latency-percentiles": load(() => calculators().then((m) => m.LatencyTool)),
};

const read = () => location.hash.replace(/^#\/?/, "");

function App() {
  const [slug, setSlug] = useState(read);
  useEffect(() => {
    const on = () => (setSlug(read()), scrollTo(0, 0));
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  const tool = getTool(slug);
  const Runner = tool && runners[slug];
  useEffect(() => void (document.title = tool ? `${tool.name} | 01TX tools` : "Free FIX and trading tools"), [tool]);
  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <main>
        {tool && Runner ? (
          <>
            <a href="#/" className="text-sm text-ink-soft hover:text-ink">All tools</a>
            <h1 className="mt-3 text-3xl font-semibold">{tool.name}</h1>
            <p className="mt-2 max-w-2xl text-ink-soft">{tool.description}</p>
            <div className="mt-6 rounded-2xl border border-line bg-surface p-4 sm:p-6">
              <Suspense fallback={<p className="text-ink-soft">Loading the tool</p>}><Runner key={slug} /></Suspense>
            </div>
            <div className="mt-10 grid gap-8 md:grid-cols-3">{tool.about.map((a) => <div key={a.title}><h2 className="font-medium">{a.title}</h2><p className="mt-2 text-sm leading-relaxed text-ink-soft">{a.text}</p></div>)}</div>
          </>
        ) : (
          <>
            <h1 className="text-3xl font-semibold">Free FIX and trading tools</h1>
            <p className="mt-2 text-ink-soft">Everything runs in your browser. Nothing you enter is sent anywhere.</p>
            {toolGroups.map((g) => (
              <section key={g.id} className="mt-10">
                <h2 className="text-lg font-medium">{g.title}</h2>
                <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{tools.filter((t) => t.group === g.id).map((t) => <a key={t.slug} href={`#/${t.slug}`} className="rounded-xl border border-line bg-surface p-4 hover:border-accent-line"><span className="block font-medium">{t.name}</span><span className="mt-1 block text-sm text-ink-soft">{t.description}</span></a>)}</div>
              </section>
            ))}
          </>
        )}
      </main>
      <footer className="mt-16 border-t border-line pt-6 text-xs text-ink-soft">This product includes software developed by quickfixengine.org (http://www.quickfixengine.org/). FIX is a trademark of FIX Protocol Limited, which has no part in these tools.</footer>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
