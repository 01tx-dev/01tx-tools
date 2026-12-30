export const SOH = "\x01";

/** A field as [tag, value]. */
export type FieldPair = [tag: number, value: string];

export interface RawField {
  tag: number;
  value: string;
  /** Position in the field list, counting malformed fields. */
  index: number;
}
export interface FramedMessage {
  /** The message with SOH delimiters, as a byte string (one char per byte). */
  bytes: string;
  /** Delimiter found in the input, before normalising. */
  delimiter: string;
  fields: RawField[];
  malformed: { index: number; text: string }[];
}

/** Data fields may contain SOH, so their length field has to be honoured. length tag -> data tag */
export const DATA_LENGTH_TAGS: ReadonlyMap<number, number> = new Map([
  [90, 91], [93, 89], [95, 96], [212, 213], [348, 349], [350, 351], [352, 353], [354, 355], [356, 357], [358, 359], [360, 361], [362, 363],
  [364, 365], [445, 446], [618, 619], [621, 622], [1184, 1185], [1277, 1278], [1280, 1281], [1282, 1283], [1397, 1398], [1401, 1402], [1403, 1404],
]);

/** UTF-8 text to a byte string. Lengths and checksums are defined over bytes, not characters. */
export function toByteString(text: string): string {
  // eslint-disable-next-line no-control-regex
  if (/^[\x00-\x7f]*$/.test(text)) return text;
  let out = "";
  for (const b of new TextEncoder().encode(text)) out += String.fromCharCode(b);
  return out;
}
/** Byte string back to text; falls back to Latin-1 when the bytes are not valid UTF-8. */
export function fromByteString(bytes: string): string {
  // eslint-disable-next-line no-control-regex
  if (/^[\x00-\x7f]*$/.test(bytes)) return bytes;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bytes, (c) => c.charCodeAt(0)));
  } catch {
    return bytes;
  }
}

export function checksum(bytes: string, end = bytes.length): string {
  let sum = 0;
  for (let i = 0; i < end; i++) sum += bytes.charCodeAt(i);
  return String(sum & 0xff).padStart(3, "0");
}

/** Works out the delimiter from the text between BeginString and BodyLength. */
export function detectDelimiter(text: string): string | null {
  const m = /8=FIXT?\.\d\.\d(?:SP\d)?([^0-9A-Za-z=][\s\S]{0,7}?)9=/.exec(text);
  if (m) return m[1]!;
  for (const d of [SOH, "|", "^A", "<SOH>", "\\x01", "\\u0001"]) if (text.includes(d)) return d;
  return null;
}

/** Splits message text (as typed, pasted or read as UTF-8) into fields. Accepts SOH, pipe, ^A, <SOH>, \x01 and similar delimiters. */
export function frame(input: string): FramedMessage {
  const text = input.replace(/^[\r\n\t ]+|[\r\n\t ]+$/g, "");
  const delimiter = detectDelimiter(text) ?? "|";
  let bytes = toByteString(delimiter === SOH ? text : text.split(delimiter).join(SOH));
  if (!bytes.endsWith(SOH)) bytes += SOH;
  return { ...splitFields(bytes), delimiter };
}

/** Frames a message that is already a byte string with SOH delimiters, as read from a socket. */
export function frameBytes(bytes: string): FramedMessage {
  return { ...splitFields(bytes), delimiter: SOH };
}

export function splitFields(bytes: string): Omit<FramedMessage, "delimiter"> {
  const fields: RawField[] = [];
  const malformed: { index: number; text: string }[] = [];
  let pos = 0;
  let index = 0;
  let dataTag = 0;
  let dataLen = 0;
  while (pos < bytes.length) {
    let end = bytes.indexOf(SOH, pos);
    if (end < 0) end = bytes.length;
    const eq = bytes.indexOf("=", pos);
    const tagText = eq > pos && eq < end ? bytes.slice(pos, eq) : "";
    if (/^[1-9]\d{0,8}$/.test(tagText)) {
      const tag = Number(tagText);
      if (tag === dataTag && dataLen > 0 && bytes[eq + 1 + dataLen] === SOH) end = eq + 1 + dataLen;
      const value = bytes.slice(eq + 1, end);
      fields.push({ tag, value, index });
      const next = DATA_LENGTH_TAGS.get(tag);
      dataTag = next && /^\d{1,7}$/.test(value) ? next : 0;
      dataLen = dataTag ? Number(value) : 0;
    } else {
      malformed.push({ index, text: bytes.slice(pos, end) });
    }
    index++;
    pos = end + 1;
  }
  return { bytes, fields, malformed };
}

/** BodyLength of a framed message: bytes after the 9= field up to and including the SOH before 10=. */
export function computeBodyLength(bytes: string): number | null {
  const start9 = bytes.startsWith("9=") ? 0 : bytes.indexOf(SOH + "9=") + 1;
  if (start9 === 0 && !bytes.startsWith("9=")) return null;
  const bodyStart = bytes.indexOf(SOH, start9) + 1;
  const trailer = bytes.lastIndexOf(SOH + "10=");
  const bodyEnd = trailer >= bodyStart - 1 ? trailer + 1 : bytes.length;
  return bodyEnd - bodyStart;
}
export function computeChecksum(bytes: string): string {
  const trailer = bytes.lastIndexOf(SOH + "10=");
  return checksum(bytes, trailer >= 0 ? trailer + 1 : bytes.length);
}

/**
 * Serialises fields into a byte string. BeginString, BodyLength and CheckSum are always
 * calculated: any 8, 9 or 10 in `fields` is dropped.
 */
export function encode(beginString: string, fields: Iterable<readonly [number, string]>): string {
  let body = "";
  for (const [tag, value] of fields) {
    if (tag === 8 || tag === 9 || tag === 10) continue;
    body += `${tag}=${value}${SOH}`;
  }
  const head = `8=${beginString}${SOH}9=${body.length}${SOH}${body}`;
  return `${head}10=${checksum(head)}${SOH}`;
}

export function withDelimiter(bytes: string, delimiter: string): string {
  return bytes.split(SOH).join(delimiter);
}

/** Recomputes BodyLength and CheckSum and leaves everything else as it was. */
export function repair(input: string): string {
  const { fields } = frame(input);
  return encode(fields.find((f) => f.tag === 8)?.value ?? "FIX.4.4", fields.map((f) => [f.tag, f.value] as const));
}

export function utcTimestamp(ms: number): string {
  const iso = new Date(ms).toISOString();
  return `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}-${iso.slice(11, 23)}`;
}
export function parseUtcTimestamp(v: string): number | null {
  const m = /^(\d{4})(\d\d)(\d\d)-(\d\d):(\d\d):(\d\d)(?:\.(\d{1,9}))?$/.exec(v);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number) as [number, number, number, number, number, number];
  if (mo < 1 || mo > 12 || d < 1 || d > new Date(Date.UTC(y, mo, 0)).getUTCDate() || h > 23 || mi > 59 || s > 60) return null;
  return Date.UTC(y, mo - 1, d, h, mi, s) + Math.floor(Number((m[7] ?? "0").padEnd(3, "0").slice(0, 3)));
}
