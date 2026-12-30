/** Compact dictionary format produced by tools/build-dictionaries.ts. */
export type RawMember = [tagOrComponent: number | string, required: 0 | 1, group?: RawMember[]];
export interface RawDictionary {
  version: string;
  fields: Record<string, [name: string, type: string, enums?: Record<string, string>]>;
  components: Record<string, RawMember[]>;
  header: RawMember[];
  trailer: RawMember[];
  messages: Record<string, [name: string, admin: 0 | 1, members: RawMember[]]>;
}

export interface FieldDef {
  tag: number;
  name: string;
  type: string;
  enums?: Record<string, string>;
}
export interface Member {
  tag: number;
  required: boolean;
  /** Component the field came from, for display. */
  component?: string;
  group?: Layout;
}
/** An ordered set of members. For a repeating group, `first` is the delimiter tag. */
export interface Layout {
  members: Member[];
  byTag: Map<number, Member>;
  first: number;
}
export interface MessageDef {
  msgType: string;
  name: string;
  admin: boolean;
  body: Layout;
}

export type DictionaryVersion = "FIX.4.0" | "FIX.4.1" | "FIX.4.2" | "FIX.4.3" | "FIX.4.4" | "FIX.5.0SP2";
export const DICTIONARY_VERSIONS: DictionaryVersion[] = ["FIX.4.0", "FIX.4.1", "FIX.4.2", "FIX.4.3", "FIX.4.4", "FIX.5.0SP2"];

/** Dictionary that applies to a BeginString. FIXT.1.1 sessions carry FIX 5.0 application messages. */
export function versionForBeginString(beginString: string | undefined): DictionaryVersion | null {
  if (beginString === "FIXT.1.1") return "FIX.5.0SP2";
  return DICTIONARY_VERSIONS.find((v) => v === beginString) ?? null;
}

export class Dictionary {
  readonly version: string;
  readonly header: Layout;
  readonly trailer: Layout;
  private readonly raw: RawDictionary;
  private readonly nameToTag = new Map<string, number>();
  private readonly nameToMsgType = new Map<string, string>();
  private readonly messageCache = new Map<string, MessageDef>();

  constructor(raw: RawDictionary) {
    this.raw = raw;
    this.version = raw.version;
    for (const [tag, f] of Object.entries(raw.fields)) this.nameToTag.set(f[0].toLowerCase(), Number(tag));
    for (const [type, m] of Object.entries(raw.messages)) this.nameToMsgType.set(m[0].toLowerCase(), type);
    this.header = this.layout(raw.header);
    this.trailer = this.layout(raw.trailer);
  }

  field(tag: number): FieldDef | undefined {
    const f = Object.hasOwn(this.raw.fields, tag) ? this.raw.fields[tag] : undefined;
    return f && { tag, name: f[0], type: f[1], ...(f[2] && { enums: f[2] }) };
  }
  tagByName(name: string): number | undefined {
    return this.nameToTag.get(name.toLowerCase());
  }
  message(msgType: string): MessageDef | undefined {
    const hit = this.messageCache.get(msgType);
    if (hit) return hit;
    const m = Object.hasOwn(this.raw.messages, msgType) ? this.raw.messages[msgType] : undefined;
    if (!m) return undefined;
    const def: MessageDef = { msgType, name: m[0], admin: m[1] === 1, body: this.layout(m[2]) };
    this.messageCache.set(msgType, def);
    return def;
  }
  msgTypeByName(name: string): string | undefined {
    return this.nameToMsgType.get(name.toLowerCase());
  }
  allFields(): FieldDef[] {
    return Object.keys(this.raw.fields).map((t) => this.field(Number(t))!);
  }
  allMessages(): { msgType: string; name: string; admin: boolean }[] {
    return Object.entries(this.raw.messages).map(([msgType, m]) => ({ msgType, name: m[0], admin: m[1] === 1 }));
  }
  /** Messages whose header, body or groups can carry the tag. */
  messagesUsing(tag: number): { msgType: string; name: string; required: boolean }[] {
    const find = (l: Layout): Member | undefined => {
      const direct = l.byTag.get(tag);
      if (direct) return direct;
      for (const m of l.members) {
        const nested = m.group && find(m.group);
        if (nested) return nested;
      }
      return undefined;
    };
    return this.allMessages().flatMap(({ msgType, name }) => {
      const def = this.message(msgType)!;
      const hit = find(def.body);
      return hit ? [{ msgType, name, required: def.body.byTag.get(tag)?.required ?? false }] : [];
    });
  }
  enumLabel(tag: number, value: string): string | undefined {
    const e = this.raw.fields[tag]?.[2];
    if (tag === 35) return this.raw.messages[value]?.[0] ?? e?.[value];
    return e && Object.hasOwn(e, value) ? e[value] : undefined;
  }

  /** Returns a copy with extra or overridden fields, and optional extra body fields per message type. */
  extend(custom: CustomDictionary): Dictionary {
    const raw: RawDictionary = structuredClone(this.raw);
    for (const f of custom.fields) {
      if (!Number.isInteger(f.tag) || f.tag < 1) throw new Error(`Invalid custom tag ${f.tag}`);
      raw.fields[f.tag] = f.enums ? [f.name, f.type, f.enums] : [f.name, f.type];
      for (const mt of f.messages ?? []) {
        const msg = raw.messages[mt];
        if (!msg) throw new Error(`Custom field ${f.tag} refers to unknown message type ${mt}`);
        if (!msg[2].some((x) => x[0] === f.tag)) msg[2].push([f.tag, f.required ? 1 : 0]);
      }
    }
    return new Dictionary(raw);
  }

  private layout(raw: RawMember[]): Layout {
    const members: Member[] = [];
    const walk = (list: RawMember[], required: boolean, component?: string, depth = 0) => {
      if (depth > 12) throw new Error("Component nesting too deep");
      for (const [ref, req, group] of list) {
        if (typeof ref === "string") {
          const c = this.raw.components[ref];
          if (!c) throw new Error(`Unknown component ${ref}`);
          walk(c, required && req === 1, ref, depth + 1);
        } else {
          members.push({ tag: ref, required: required && req === 1, ...(component && { component }), ...(group && { group: this.layout(group) }) });
        }
      }
    };
    walk(raw, true);
    const byTag = new Map<number, Member>();
    for (const m of members) if (!byTag.has(m.tag)) byTag.set(m.tag, m);
    return { members, byTag, first: members[0]?.tag ?? 0 };
  }
}

export interface CustomField {
  tag: number;
  name: string;
  type: string;
  enums?: Record<string, string>;
  /** Message types allowed to carry the field. */
  messages?: string[];
  required?: boolean;
}
export interface CustomDictionary {
  fields: CustomField[];
}

/** Enum names such as PARTIALLY_FILLED as normal text. Mixed-case names such as NewOrderSingle stay as they are. */
export const labelText = (label: string): string => (label === label.toUpperCase() ? label.replaceAll("_", " ").toLowerCase() : label);
