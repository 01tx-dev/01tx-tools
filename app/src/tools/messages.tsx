"use client";

import { useMemo, useState } from "react";
import { compare, computeBodyLength, computeChecksum, decode, encode, frame, fromByteString, fromJson, labelText, repair, toByteString, toJson, utcTimestamp, versionForBeginString, VOLATILE_TAGS, withDelimiter, type DictionaryVersion, type FieldPair, type FramedMessage } from "@01tx/fix-core";
import { cn } from "@/lib/utils";
import { Action, attempt, FieldTable, Input, inputClass, Issues, ORDER, Output, Problem, Results, sample, Select, useDictionary, versionOptions } from "../kit";

const SAMPLE_ORDER = sample("D", ORDER, 2);
const SAMPLE_BOOK = sample("W", [[262, "MD-1"], [55, "EURUSD"], [268, "2"], [269, "0"], [270, "1.08498"], [271, "1000000"], [269, "1"], [270, "1.08502"], [271, "2000000"]], 9, "LP01", "CLIENT01");
const BROKEN = SAMPLE_ORDER.replace("54=1", "54=Z").replace("|44=1.08500", "");
const begin = (m: FramedMessage) => m.fields.find((f) => f.tag === 8)?.value;
const readable = (bytes: string) => fromByteString(withDelimiter(bytes, "|"));
const useFramed = (text: string) => useMemo(() => frame(text.trim()), [text]);
const NOT_FIX = "No FIX message found. It should start with 8=FIX.";

function useMessage(text: string) {
  const framed = useFramed(text);
  const dict = useDictionary(begin(framed));
  const msg = useMemo(() => decode(framed, dict), [framed, dict]);
  const known = versionForBeginString(begin(framed));
  return { framed, dict, msg, error: !text.trim() ? null : !framed.fields.length || !begin(framed) ? NOT_FIX : !known ? `There is no dictionary for ${begin(framed)}` : null, loading: !!known && !dict };
}

export function Parser() {
  const [text, setText] = useState(`${SAMPLE_ORDER}\n${SAMPLE_BOOK}`);
  const [at, setAt] = useState(0);
  const lines = useMemo(() => text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 200), [text]);
  const index = Math.min(at, Math.max(0, lines.length - 1));
  const { msg, error, loading } = useMessage(lines[index] ?? "");
  const errors = msg.issues.filter((i) => i.severity === "error").length;
  return (
    <div className="space-y-5">
      <Input label="FIX messages, one per line" value={text} onChange={setText} sampleText={`${SAMPLE_ORDER}\n${SAMPLE_BOOK}`} />
      {lines.length > 1 && <div className="flex flex-wrap gap-1.5">{lines.map((l, i) => <Action key={i} aria-pressed={i === index} className={cn(i === index && "border-accent-line text-ink")} onClick={() => setAt(i)}>Message {i + 1}</Action>)}</div>}
      {error ? <Problem>{error}</Problem> : lines.length > 0 && !loading && <>
        <p className="text-ink"><strong>{msg.msgName ?? "Unknown message"}</strong> <span className="font-mono text-sm text-ink-soft">35={msg.msgType}, {msg.dictionary}</span>{errors > 0 && <span className="ml-3 text-sm text-down">{errors} {errors === 1 ? "error" : "errors"}</span>}</p>
        {errors > 0 && <Issues issues={msg.issues} />}
        <FieldTable fields={msg.fields} issues={msg.issues} />
        <Output label="As JSON" text={JSON.stringify(toJson(msg), null, 2)} file="fix-message.json" />
      </>}
    </div>
  );
}

export function Validator() {
  const [text, setText] = useState(BROKEN);
  const { msg, error, loading } = useMessage(text);
  const errors = msg.issues.filter((i) => i.severity === "error").length;
  return (
    <div className="space-y-5">
      <Input label="FIX message" value={text} onChange={setText} sampleText={BROKEN} />
      {error ? <Problem>{error}</Problem> : text.trim() && !loading && <>
        <p role="status" className={cn("text-lg font-medium", msg.valid ? "text-up" : "text-down")}>{msg.valid ? `Valid ${msg.dictionary} ${msg.msgName}` : `${errors} ${errors === 1 ? "error" : "errors"} found`}</p>
        <Issues issues={msg.issues} />
        <FieldTable fields={msg.fields} issues={msg.issues} />
        <Output label="Issues as text" text={msg.issues.map((i) => `${i.severity}: ${i.message}`).join("\n") || "No issues"} file="fix-validation.txt" />
      </>}
    </div>
  );
}

function WrongLengthOr({ kind }: { kind: "checksum" | "length" }) {
  const start = kind === "checksum" ? SAMPLE_ORDER.replace(/10=\d+/, "10=000") : SAMPLE_ORDER.replace(/\|9=\d+/, "|9=100");
  const [text, setText] = useState(start);
  const m = useFramed(text);
  const get = (t: number) => m.fields.find((f) => f.tag === t)?.value;
  const length = computeBodyLength(m.bytes);
  const end = m.bytes.lastIndexOf("\x0110=");
  const summed = end < 0 ? (m.bytes.endsWith("\x01") ? m.bytes : `${m.bytes}\x01`) : m.bytes.slice(0, end + 1);
  const total = [...summed].reduce((n, c) => n + c.charCodeAt(0), 0);
  const bodyAt = m.bytes.indexOf("\x01", m.bytes.indexOf("\x019=") + 1) + 1;
  const counted = summed.slice(bodyAt);
  const row = (own: string | undefined, right: string): [string, React.ReactNode, string?] => ["In the message", <span key="v" className={own === right ? "text-up" : "text-down"}>{own ?? "missing"}</span>, own === right ? "Correct" : "Does not match"];
  return (
    <div className="space-y-5">
      <Input label="FIX message" value={text} onChange={setText} sampleText={start} />
      {text.trim() && (!begin(m) ? <Problem>{NOT_FIX}</Problem> : <>
        {kind === "checksum"
          ? <Results items={[["CheckSum (10)", String(total % 256).padStart(3, "0"), `${total.toLocaleString("en-US")} mod 256`], row(get(10), computeChecksum(m.bytes)), ["Bytes added", summed.length]]} />
          : length === null ? <Problem>The message has no BodyLength (9) field to measure from.</Problem> : <Results items={[["BodyLength (9)", length], row(get(9), String(length)), ["Whole message", `${m.bytes.length} bytes`]]} />}
        {kind === "length" && length !== null && <div><p className="mb-1.5 text-sm text-ink-soft">The highlighted part is counted</p><p className="break-all rounded-lg border border-line bg-base p-3 font-mono text-[13px] leading-relaxed text-ink-soft">{readable(m.bytes.slice(0, bodyAt))}<mark className="bg-accent-soft text-ink">{readable(counted)}</mark>{readable(m.bytes.slice(summed.length))}</p></div>}
        <Output label="Corrected message" text={readable(frame(repair(text.trim())).bytes)} file="fix-message.txt" />
      </>)}
    </div>
  );
}
export const Checksum = () => <WrongLengthOr kind="checksum" />;
export const BodyLength = () => <WrongLengthOr kind="length" />;

const DELIMITERS = [["|", "Pipe  |"], ["\x01", "SOH (byte 1)"], ["^A", "^A"], ["\\x01", "\\x01"], ["<SOH>", "<SOH>"], [";", "Semicolon  ;"], ["\n", "New line"]] as const;
export function SohConverter() {
  const start = SAMPLE_ORDER.replaceAll("|", "^A");
  const [text, setText] = useState(start);
  const [to, setTo] = useState<(typeof DELIMITERS)[number][0]>("|");
  const out = useMemo(() => text.split(/\r?\n/).map((l) => {
    const m = frame(l.trim());
    return begin(m) ? fromByteString(withDelimiter(m.bytes, to)) : l;
  }).join("\n"), [text, to]);
  const found = useFramed(text.split(/\r?\n/)[0] ?? "").delimiter;
  return (
    <div className="space-y-5">
      <Input label="FIX messages, one per line" value={text} onChange={setText} sampleText={start} />
      <div className="grid gap-4 sm:grid-cols-2"><Select label="Convert to" value={to} onChange={setTo} options={DELIMITERS} />{text.trim() && <p className="self-end pb-2 text-sm text-ink-soft">Found in the input: <span className="font-mono text-ink">{found === "\x01" ? "SOH" : found}</span></p>}</div>
      <Output label={to === "\x01" ? "Result. SOH is there, but browsers do not draw it" : "Result"} text={out} file="fix-messages.txt" />
    </div>
  );
}

export function Comparator() {
  const right = sample("D", ORDER.map(([t, v]) => (t === 11 ? [t, "ORD-1002"] : t === 38 ? [t, "2000000"] : t === 59 ? [t, "3"] : [t, v]) as FieldPair).concat([[1, "ACC-9"]]), 3);
  const [a, setA] = useState(SAMPLE_ORDER);
  const [b, setB] = useState(right);
  const [all, setAll] = useState(false);
  const fa = useFramed(a);
  const fb = useFramed(b);
  const dict = useDictionary(begin(fa) ?? begin(fb));
  const diff = useMemo(() => compare(a.trim(), b.trim(), dict), [a, b, dict]);
  const shown = diff.filter((d) => all || (d.status !== "same" && !VOLATILE_TAGS.has(d.tag)));
  const color = { same: "text-ink-soft", changed: "text-warn", added: "text-up", removed: "text-down" };
  return (
    <div className="space-y-5">
      <div className="grid gap-5 lg:grid-cols-2"><Input label="First message" value={a} onChange={setA} sampleText={SAMPLE_ORDER} /><Input label="Second message" value={b} onChange={setB} sampleText={right} /></div>
      {a.trim() && b.trim() && (!begin(fa) || !begin(fb) ? <Problem>{NOT_FIX}</Problem> : <>
        <label className="flex items-center gap-2 text-sm text-ink-soft"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Show equal fields and session fields too</label>
        {shown.length === 0 ? <p className="text-ink-soft">No differences.</p> : (
          <div className="overflow-x-auto rounded-xl border border-line"><table className="w-full min-w-[34rem] text-sm">
            <thead className="bg-surface-2 text-left text-xs text-ink-soft"><tr>{["Tag", "Field", "First", "Second", "Result"].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
            <tbody className="font-mono text-[13px]">{shown.map((d) => <tr key={`${d.tag}-${d.occurrence}`} className="border-t border-line"><td className="px-3 py-1.5 text-accent">{d.tag}</td><td className="px-3 py-1.5 text-ink-soft">{d.name}{d.occurrence > 1 && ` #${d.occurrence}`}</td><td className="break-all px-3 py-1.5">{d.left}</td><td className="break-all px-3 py-1.5">{d.right}</td><td className={cn("px-3 py-1.5 font-sans", color[d.status])}>{d.status}</td></tr>)}</tbody>
          </table></div>)}
        <Output label="Differences as text" text={shown.map((d) => `${d.tag} ${d.name}: ${d.left ?? "(none)"} -> ${d.right ?? "(none)"}`).join("\n")} file="fix-differences.txt" />
      </>)}
    </div>
  );
}

export function FixToJson() {
  const [text, setText] = useState(SAMPLE_BOOK);
  const { msg, error, loading } = useMessage(text);
  return (
    <div className="space-y-5">
      <Input label="FIX message" value={text} onChange={setText} sampleText={SAMPLE_BOOK} />
      {error ? <Problem>{error}</Problem> : !loading && <Output label="JSON" text={text.trim() ? JSON.stringify(toJson(msg), null, 2) : ""} file="fix-message.json" />}
    </div>
  );
}

const SAMPLE_JSON = JSON.stringify({ BeginString: "FIX.4.4", MsgType: "D", SenderCompID: "CLIENT01", TargetCompID: "LP01", MsgSeqNum: 2, SendingTime: "20260105-10:00:00.000", ClOrdID: "ORD-1001", Symbol: "EURUSD", Side: "1", TransactTime: "20260105-10:00:00.000", OrderQty: 1000000, OrdType: "2", Price: "1.08500" }, null, 2);
export function JsonToFix() {
  const [text, setText] = useState(SAMPLE_JSON);
  const [version, setVersion] = useState<DictionaryVersion>("FIX.4.4");
  const dict = useDictionary(version);
  const out = useMemo(() => {
    if (!dict || !text.trim()) return { value: "", error: undefined };
    return attempt(() => {
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch (e) {
        throw new Error(`This is not valid JSON: ${(e as Error).message}`);
      }
      return fromByteString(withDelimiter(fromJson(json, dict), "|"));
    });
  }, [dict, text]);
  return (
    <div className="space-y-5">
      <Input label="JSON" value={text} onChange={setText} sampleText={SAMPLE_JSON} rows={14} />
      <div className="sm:w-1/2"><Select label="Dictionary" value={version} onChange={setVersion} options={versionOptions} /></div>
      {out.error ? <Problem>{out.error}</Problem> : <Output label="FIX message" text={out.value ?? ""} file="fix-message.txt" />}
    </div>
  );
}

export function Builder() {
  const initial = ORDER.filter(([t]) => t !== 21);
  const [version, setVersion] = useState<DictionaryVersion>("FIX.4.4");
  const [type, setType] = useState("D");
  const [header, setHeader] = useState({ sender: "CLIENT01", target: "LP01", seq: "2", time: "20260105-10:00:00.000" });
  const [fields, setFields] = useState<FieldPair[]>(initial);
  const [add, setAdd] = useState("");
  const dict = useDictionary(version);
  const def = dict?.message(type);
  const choose = (t: string) => {
    setType(t);
    setFields(dict?.message(t)?.body.members.filter((m) => m.required).map((m): FieldPair => [m.tag, ORDER.find(([x]) => x === m.tag)?.[1] ?? ""]) ?? []);
  };
  const filled = fields.filter(([, v]) => v);
  const h = (t: number, v: string): FieldPair[] => (v ? [[t, v]] : []);
  const bytes = encode(version === "FIX.5.0SP2" ? "FIXT.1.1" : version, [[35, type], ...h(49, header.sender), ...h(56, header.target), ...h(34, header.seq), ...h(52, header.time), ...filled].map(([t, v]) => [t as number, toByteString(v as string)] as const));
  const text = readable(bytes);
  const msg = useMemo(() => decode(text, dict), [text, dict]);
  const tag = /^\d+$/.test(add.trim()) ? Number(add) : dict?.tagByName(add.trim());
  const addField = () => {
    if (!tag) return;
    setFields([...fields, [tag, ""]]);
    setAdd("");
  };
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Select label="FIX version" value={version} onChange={setVersion} options={versionOptions} />
        <Select label="Message type" value={type} onChange={choose} options={(dict?.allMessages() ?? [{ msgType: "D", name: "NewOrderSingle" }]).map((m) => [m.msgType, `${m.name} (${m.msgType})`] as const)} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {([["sender", "SenderCompID (49)"], ["target", "TargetCompID (56)"], ["seq", "MsgSeqNum (34)"], ["time", "SendingTime (52)"]] as const).map(([k, l]) => <label key={k} className="block"><span className="mb-1.5 block text-sm text-ink-soft">{l}</span><input className={cn(inputClass, "font-mono")} value={header[k]} onChange={(e) => setHeader({ ...header, [k]: e.target.value })} /></label>)}
      </div>
      <div className="space-y-2">
        {fields.map(([t, v], i) => {
          const f = dict?.field(t);
          const set = (value: string) => setFields(fields.map((x, n) => (n === i ? [t, value] : x)));
          return (
            <div key={i} className="grid grid-cols-[1fr_auto] items-center gap-2 sm:grid-cols-[13rem_1fr_auto]">
              <span className="truncate text-sm text-ink-soft max-sm:col-span-2"><span className="font-mono text-accent">{t}</span> {f?.name ?? "not in dictionary"}{def?.body.byTag.get(t)?.required && <span className="text-accent"> required</span>}</span>
              <span className="flex gap-2">
                <input aria-label={f?.name ?? `Tag ${t}`} className={cn(inputClass, "font-mono")} value={v} onChange={(e) => set(e.target.value)} />
                {f?.enums && f.type !== "NUMINGROUP" && <select aria-label={`Known values of ${f.name}`} className={cn(inputClass, "w-40 shrink-0 max-sm:w-24")} value={Object.hasOwn(f.enums, v) ? v : ""} onChange={(e) => set(e.target.value)}><option value="">Choose</option>{Object.entries(f.enums).map(([k, l]) => <option key={k} value={k}>{k} {labelText(l)}</option>)}</select>}
              </span>
              <Action aria-label={`Remove ${f?.name ?? t}`} onClick={() => setFields(fields.filter((_, n) => n !== i))}>Remove</Action>
            </div>
          );
        })}
      </div>
      <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => (e.preventDefault(), addField())}>
        <input aria-label="Tag number or field name to add" list="builder-fields" className={cn(inputClass, "w-64")} placeholder="Tag number or name" value={add} onChange={(e) => setAdd(e.target.value)} />
        <datalist id="builder-fields">{def?.body.members.filter((m) => !fields.some(([t]) => t === m.tag)).map((m) => <option key={m.tag} value={dict?.field(m.tag)?.name}>{m.tag}</option>)}</datalist>
        <Action type="submit" disabled={!tag}>Add field</Action>
        <Action onClick={() => setHeader({ ...header, time: utcTimestamp(Date.now()) })}>Use the current time</Action>
        <Action onClick={() => (setVersion("FIX.4.4"), setType("D"), setFields(initial))}>Sample</Action>
        <Action onClick={() => choose(type)}>Reset</Action>
      </form>
      <Output label="FIX message" text={text} file="fix-message.txt" />
      {dict && (msg.issues.length ? <Issues issues={msg.issues} /> : <p className="text-sm text-up">Valid {msg.dictionary} message</p>)}
    </div>
  );
}
