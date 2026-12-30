import { computeBodyLength, computeChecksum, frame, fromByteString, parseUtcTimestamp, type FramedMessage, type RawField } from "./codec.ts";
import { Decimal } from "./decimal.ts";
import type { Dictionary, Layout } from "./dictionary.ts";

export type Severity = "error" | "warning" | "info";
export type IssueCode =
  | "MALFORMED_FIELD" | "EMPTY_VALUE" | "HEADER_ORDER" | "BODY_LENGTH" | "CHECKSUM" | "TRAILER_ORDER" | "MISSING_REQUIRED" | "UNKNOWN_TAG"
  | "USER_DEFINED_TAG" | "TAG_NOT_ALLOWED" | "UNKNOWN_MSGTYPE" | "BAD_FORMAT" | "BAD_ENUM" | "DUPLICATE_TAG" | "FIELD_ORDER" | "GROUP_COUNT"
  | "GROUP_ORDER" | "BUSINESS_RULE" | "NO_DICTIONARY";

export interface Issue {
  severity: Severity;
  code: IssueCode;
  message: string;
  tag?: number;
  /** Index of the field in the message. */
  index?: number;
  /** Suggested SessionRejectReason (373) when the rule maps to one. */
  rejectReason?: number;
}

export interface DecodedField {
  index: number;
  tag: number;
  name: string;
  type: string;
  value: string;
  label?: string;
  section: "header" | "body" | "trailer";
  required: boolean;
  component?: string;
  instances?: DecodedField[][];
}

export interface DecodedMessage {
  bytes: string;
  delimiter: string;
  beginString?: string;
  dictionary?: string;
  msgType?: string;
  msgName?: string;
  fields: DecodedField[];
  issues: Issue[];
  /** True when there are no error-level issues. */
  valid: boolean;
}

export interface DecodeOptions {
  /** Skip rules about field combinations, such as a limit order without a price. */
  businessRules?: boolean;
}

const INT = /^-?\d{1,18}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d:([0-5]\d|60)(\.\d{1,9})?$/;

export function checkFormat(type: string, v: string): string | null {
  switch (type) {
    case "INT":
      return INT.test(v) ? null : "an integer";
    case "LENGTH": case "NUMINGROUP": case "SEQNUM":
      return /^\d{1,18}$/.test(v) ? null : "a non-negative integer";
    case "DAYOFMONTH":
      return /^\d{1,2}$/.test(v) && +v >= 1 && +v <= 31 ? null : "a day from 1 to 31";
    case "FLOAT": case "PRICE": case "QTY": case "QUANTITY": case "AMT": case "PERCENTAGE": case "PRICEOFFSET":
      return Decimal.tryParse(v) && !v.startsWith("+") ? null : "a decimal number";
    case "BOOLEAN":
      return v === "Y" || v === "N" ? null : "Y or N";
    case "UTCTIMESTAMP":
      return parseUtcTimestamp(v) !== null ? null : "a UTC timestamp like 20260102-15:04:05.123";
    case "UTCTIMEONLY":
      return TIME.test(v) ? null : "a UTC time like 15:04:05.123";
    case "UTCDATE": case "UTCDATEONLY": case "LOCALMKTDATE":
      return parseUtcTimestamp(`${v}-00:00:00`) !== null ? null : "a date like 20260102";
    case "MONTHYEAR":
      return /^\d{4}(0[1-9]|1[0-2])([0-3]\d|w[1-5])?$/.test(v) ? null : "a month like 202601";
    case "CURRENCY":
      return /^[A-Z]{3}$/.test(v) ? null : "a three-letter currency code";
    default:
      return null;
  }
}

export function decode(input: string | FramedMessage, dict: Dictionary | null, options: DecodeOptions = {}): DecodedMessage {
  const msg = typeof input === "string" ? frame(input) : input;
  const issues: Issue[] = [];
  const add = (severity: Severity, code: IssueCode, message: string, extra: Partial<Issue> = {}) => issues.push({ severity, code, message, ...extra });
  const { fields: raw } = msg;

  for (const m of msg.malformed)
    add("error", "MALFORMED_FIELD", `Field ${m.index + 1} is not in tag=value form: "${fromByteString(m.text).slice(0, 60)}"`, { index: m.index, rejectReason: 0 });

  // Framing: 8, 9, 35 first, 10 last, length and checksum over bytes.
  [8, 9, 35].forEach((tag, i) => {
    if (raw[i]?.tag !== tag) add("error", "HEADER_ORDER", `Field ${i + 1} must be tag ${tag}, found ${raw[i] ? `tag ${raw[i]!.tag}` : "nothing"}`, { tag, rejectReason: 14 });
  });
  const f9 = raw.find((f) => f.tag === 9);
  if (f9) {
    const actual = computeBodyLength(msg.bytes);
    if (actual !== null && f9.value !== String(actual) && Number(f9.value) !== actual)
      add("error", "BODY_LENGTH", `BodyLength (9) says ${f9.value}, the body is ${actual} bytes`, { tag: 9, index: f9.index });
  }
  const last = raw.at(-1);
  if (last?.tag !== 10) add("error", "TRAILER_ORDER", "The message must end with CheckSum (10)", { tag: 10, rejectReason: 14 });
  else {
    const expected = computeChecksum(msg.bytes);
    if (last.value !== expected) add("error", "CHECKSUM", `CheckSum (10) says ${last.value}, calculated ${expected}`, { tag: 10, index: last.index });
  }

  const beginString = raw.find((f) => f.tag === 8)?.value;
  const msgType = raw.find((f) => f.tag === 35)?.value;
  const result = (fields: DecodedField[], msgName?: string): DecodedMessage => ({
    bytes: msg.bytes,
    delimiter: msg.delimiter,
    ...(beginString !== undefined && { beginString }),
    ...(dict && { dictionary: dict.version }),
    ...(msgType !== undefined && { msgType }),
    ...(msgName !== undefined && { msgName }),
    fields,
    issues,
    valid: !issues.some((i) => i.severity === "error"),
  });

  if (!dict) {
    add("warning", "NO_DICTIONARY", `No dictionary for BeginString "${beginString ?? ""}"; fields are shown without names`);
    return result(raw.map((f) => ({ index: f.index, tag: f.tag, name: "", type: "", value: fromByteString(f.value), section: "body", required: false })));
  }

  const def = msgType === undefined ? undefined : dict.message(msgType);
  if (msgType !== undefined && !def) add("error", "UNKNOWN_MSGTYPE", `MsgType (35) "${msgType}" is not defined in ${dict.version}`, { tag: 35, rejectReason: 11 });

  const describe = (f: RawField, section: DecodedField["section"], member?: { required: boolean; component?: string }): DecodedField => {
    const fd = dict.field(f.tag);
    const value = fromByteString(f.value);
    const out: DecodedField = {
      index: f.index, tag: f.tag, name: fd?.name ?? "", type: fd?.type ?? "", value, section,
      required: member?.required ?? false, ...(member?.component && { component: member.component }),
    };
    if (value === "") add("error", "EMPTY_VALUE", `${label(f.tag)} has no value`, { tag: f.tag, index: f.index, rejectReason: 4 });
    else if (fd) {
      const want = checkFormat(fd.type, value);
      if (want) add("error", "BAD_FORMAT", `${label(f.tag)} must be ${want}, got "${value.slice(0, 40)}"`, { tag: f.tag, index: f.index, rejectReason: 6 });
      else if (fd.enums && fd.type !== "NUMINGROUP") {
        const multi = fd.type.startsWith("MULTIPLE");
        const parts = multi ? value.split(" ") : [value];
        const bad = parts.filter((p) => !Object.hasOwn(fd.enums!, p));
        if (bad.length) add("error", "BAD_ENUM", `${label(f.tag)} value "${bad.join(" ")}" is not defined in ${dict.version}`, { tag: f.tag, index: f.index, rejectReason: 5 });
        const names = parts.map((p) => dict.enumLabel(f.tag, p)).filter(Boolean);
        if (names.length) out.label = names.join(", ");
      }
    }
    return out;
  };
  const label = (tag: number) => {
    const name = dict.field(tag)?.name;
    return name ? `${name} (${tag})` : `Tag ${tag}`;
  };

  let pos = 0;
  /** Reads a repeating group whose count field is at pos - 1. */
  const readGroup = (countField: RawField, layout: Layout, section: DecodedField["section"]): DecodedField[][] => {
    const instances: DecodedField[][] = [];
    const declared = Number(countField.value);
    while (pos < raw.length) {
      const f = raw[pos]!;
      if (f.tag !== layout.first) {
        if (instances.length === 0 && layout.byTag.has(f.tag))
          add("error", "GROUP_ORDER", `Each ${label(countField.tag)} entry must start with ${label(layout.first)}, found ${label(f.tag)}`, { tag: f.tag, index: f.index, rejectReason: 15 });
        else break;
      }
      const entry: DecodedField[] = [];
      const seen = new Set<number>();
      let lastPos = -1;
      while (pos < raw.length) {
        const g = raw[pos]!;
        if (g.tag === layout.first && entry.length > 0) break;
        const member = layout.byTag.get(g.tag);
        if (!member) {
          // Custom tags inside an entry belong to it; anything else ends the group.
          if (g.tag < 5000 || dict.field(g.tag)) break;
          pos++;
          entry.push(describe(g, section));
          add("info", "USER_DEFINED_TAG", `Tag ${g.tag} is user-defined and not in the dictionary`, { tag: g.tag, index: g.index });
          continue;
        }
        if (seen.has(g.tag)) {
          add("error", "DUPLICATE_TAG", `${label(g.tag)} appears twice in one ${label(countField.tag)} entry`, { tag: g.tag, index: g.index, rejectReason: 13 });
        }
        seen.add(g.tag);
        const at = layout.members.indexOf(member);
        if (at < lastPos) add("warning", "GROUP_ORDER", `${label(g.tag)} is out of dictionary order inside ${label(countField.tag)}`, { tag: g.tag, index: g.index, rejectReason: 15 });
        lastPos = Math.max(lastPos, at);
        pos++;
        const node = describe(g, section, member);
        if (member.group) node.instances = readGroup(g, member.group, section);
        entry.push(node);
      }
      for (const m of layout.members)
        if (m.required && !seen.has(m.tag))
          add("error", "MISSING_REQUIRED", `Entry ${instances.length + 1} of ${label(countField.tag)} is missing ${label(m.tag)}`, { tag: m.tag, index: f.index, rejectReason: 1 });
      instances.push(entry);
    }
    if (Number.isInteger(declared) && declared !== instances.length)
      add("error", "GROUP_COUNT", `${label(countField.tag)} says ${declared}, found ${instances.length}`, { tag: countField.tag, index: countField.index, rejectReason: 16 });
    return instances;
  };

  const out: DecodedField[] = [];
  const seenTop = new Set<number>();
  let section: DecodedField["section"] = "header";
  while (pos < raw.length) {
    const f = raw[pos++]!;
    const inHeader = dict.header.byTag.get(f.tag);
    const inTrailer = dict.trailer.byTag.get(f.tag);
    const inBody = def?.body.byTag.get(f.tag);
    let member = inHeader;
    if (section === "header" && !inHeader) section = "body";
    if (section === "body" && inTrailer && !inBody) section = "trailer";
    let where = section;
    if (section === "body") member = inBody;
    else if (section === "trailer") member = inTrailer;
    if (!member && section !== "header") {
      if (inHeader) {
        where = "header";
        member = inHeader;
        add("error", "FIELD_ORDER", `Header field ${label(f.tag)} appears after the body started`, { tag: f.tag, index: f.index, rejectReason: 14 });
      } else if (inBody) {
        where = "body";
        member = inBody;
        add("error", "FIELD_ORDER", `Body field ${label(f.tag)} appears after the trailer started`, { tag: f.tag, index: f.index, rejectReason: 14 });
      } else if (!dict.field(f.tag)) {
        if (f.tag >= 5000) add("info", "USER_DEFINED_TAG", `Tag ${f.tag} is user-defined and not in the dictionary`, { tag: f.tag, index: f.index });
        else add("error", "UNKNOWN_TAG", `Tag ${f.tag} is not defined in ${dict.version}`, { tag: f.tag, index: f.index, rejectReason: 0 });
      } else if (def) {
        add("error", "TAG_NOT_ALLOWED", `${label(f.tag)} is not defined for ${def.name} (${def.msgType})`, { tag: f.tag, index: f.index, rejectReason: 2 });
      }
    }
    if (seenTop.has(f.tag)) add("error", "DUPLICATE_TAG", `${label(f.tag)} appears more than once outside a repeating group`, { tag: f.tag, index: f.index, rejectReason: 13 });
    seenTop.add(f.tag);
    const node = describe(f, where, member);
    if (member?.group) node.instances = readGroup(f, member.group, where);
    out.push(node);
  }

  const missing = (layout: Layout, where: string) => {
    for (const m of layout.members)
      if (m.required && !seenTop.has(m.tag) && ![8, 9, 10, 35].includes(m.tag))
        add("error", "MISSING_REQUIRED", `Required ${where} field ${label(m.tag)} is missing`, { tag: m.tag, rejectReason: 1 });
  };
  missing(dict.header, "header");
  if (def) missing(def.body, def.name);
  if (def && options.businessRules !== false) businessRules(out, msgType!, add);

  return result(out, def?.name);
}

/** Conditional rules the dictionary format cannot express. Reported as warnings: venues differ. */
function businessRules(fields: DecodedField[], msgType: string, add: (s: Severity, c: IssueCode, m: string, e?: Partial<Issue>) => void): void {
  const get = (tag: number) => fields.find((f) => f.tag === tag)?.value;
  const dec = (tag: number) => {
    const v = get(tag);
    return v === undefined ? null : Decimal.tryParse(v);
  };
  if (msgType === "D" || msgType === "G") {
    const ordType = get(40);
    if ((ordType === "2" || ordType === "4") && get(44) === undefined) add("warning", "BUSINESS_RULE", "A limit order should carry Price (44)", { tag: 44 });
    if ((ordType === "3" || ordType === "4") && get(99) === undefined) add("warning", "BUSINESS_RULE", "A stop order should carry StopPx (99)", { tag: 99 });
    const qty = dec(38);
    if (qty && qty.sign() <= 0) add("warning", "BUSINESS_RULE", "OrderQty (38) should be greater than zero", { tag: 38 });
    if (get(59) === "6" && get(432) === undefined && get(126) === undefined) add("warning", "BUSINESS_RULE", "A GTD order should carry ExpireDate (432) or ExpireTime (126)", { tag: 59 });
  }
  if (msgType === "8") {
    const qty = dec(38), cum = dec(14), leaves = dec(151), status = get(39), last = dec(32);
    if (qty && cum && cum.gt(qty)) add("warning", "BUSINESS_RULE", `CumQty (14) ${cum} is greater than OrderQty (38) ${qty}`, { tag: 14 });
    const closed = ["2", "3", "4", "8", "C"].includes(status ?? "");
    if (closed && leaves && !leaves.isZero()) add("warning", "BUSINESS_RULE", `LeavesQty (151) should be 0 when the order is closed (OrdStatus ${status})`, { tag: 151 });
    if (!closed && qty && cum && leaves && !cum.add(leaves).eq(qty)) add("warning", "BUSINESS_RULE", `CumQty ${cum} + LeavesQty ${leaves} does not equal OrderQty ${qty}`, { tag: 151 });
    if (last && cum && last.gt(cum) && get(150) === "F") add("warning", "BUSINESS_RULE", `LastQty (32) ${last} is greater than CumQty (14) ${cum}`, { tag: 32 });
    if (cum && !cum.isZero() && dec(6)?.isZero()) add("warning", "BUSINESS_RULE", "AvgPx (6) is 0 although CumQty (14) is not", { tag: 6 });
  }
}

/** Depth-first list of fields, with nesting depth and group entry number, for table views. */
export function flatten(fields: DecodedField[], depth = 0): { field: DecodedField; depth: number; entry?: number }[] {
  return fields.flatMap((field) => [
    { field, depth },
    ...(field.instances ?? []).flatMap((inst, i) => flatten(inst, depth + 1).map((r, j) => (j === 0 ? { ...r, entry: i + 1 } : r))),
  ]);
}
