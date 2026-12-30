// Converts third_party/quickfix-spec/*.xml into compact JSON dictionaries for @01tx/fix-core.
// Run: npm run dictionaries. Output is committed so builds never need the XML.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

type Node = { tag: string; attrs: Record<string, string>; children: Node[] };

/** The spec files are plain element/attribute XML with no text nodes, so a small tokenizer is enough. */
function parseXml(xml: string): Node {
  const root: Node = { tag: "#root", attrs: {}, children: [] };
  const stack = [root];
  for (const m of xml.replace(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>/g, "").matchAll(/<(\/?)([\w-]+)((?:\s+[\w-]+\s*=\s*(?:'[^']*'|"[^"]*"))*)\s*(\/?)>/g)) {
    const [, close, tag, rawAttrs, self] = m;
    if (close) {
      const top = stack.pop();
      if (top?.tag !== tag) throw new Error(`Mismatched </${tag}>`);
      continue;
    }
    const attrs: Record<string, string> = {};
    for (const a of rawAttrs!.matchAll(/([\w-]+)\s*=\s*(?:'([^']*)'|"([^"]*)")/g)) attrs[a[1]!] = (a[2] ?? a[3] ?? "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&apos;/g, "'").replace(/&quot;/g, '"');
    const node: Node = { tag: tag!, attrs, children: [] };
    stack.at(-1)!.children.push(node);
    if (!self) stack.push(node);
  }
  if (stack.length !== 1) throw new Error("Unclosed element");
  return root.children[0]!;
}

const child = (n: Node, tag: string) => n.children.find((c) => c.tag === tag);
const SPEC = "third_party/quickfix-spec/";
const OUT = "packages/fix-core/dictionaries/";
mkdirSync(OUT, { recursive: true });

function convert(version: string, file: string, transportFile?: string) {
  const app = parseXml(readFileSync(SPEC + file, "utf8"));
  const transport = transportFile ? parseXml(readFileSync(SPEC + transportFile, "utf8")) : app;
  const sources = transport === app ? [app] : [transport, app];
  const byName = new Map<string, number>();
  const fields: Record<string, unknown[]> = {};
  for (const s of sources)
    for (const f of child(s, "fields")!.children) {
      const tag = Number(f.attrs.number);
      byName.set(f.attrs.name!, tag);
      const values = f.children.filter((v) => v.tag === "value");
      const enums = Object.fromEntries(values.map((v) => [v.attrs.enum!, v.attrs.description!]));
      fields[tag] = values.length ? [f.attrs.name, f.attrs.type, enums] : [f.attrs.name, f.attrs.type];
    }
  const members = (n: Node): unknown[] =>
    n.children.map((c) => {
      const req = c.attrs.required === "Y" ? 1 : 0;
      if (c.tag === "component") return [c.attrs.name, req];
      const tag = byName.get(c.attrs.name!);
      if (tag === undefined) throw new Error(`${file}: unknown field ${c.attrs.name}`);
      return c.tag === "group" ? [tag, req, members(c)] : [tag, req];
    });
  const components: Record<string, unknown[]> = {};
  const messages: Record<string, unknown[]> = {};
  for (const s of sources) {
    for (const c of child(s, "components")?.children ?? []) components[c.attrs.name!] = members(c);
    for (const m of child(s, "messages")!.children) messages[m.attrs.msgtype!] = [m.attrs.name, m.attrs.msgcat === "admin" ? 1 : 0, members(m)];
  }
  const out = { version, fields, components, header: members(child(transport, "header")!), trailer: members(child(transport, "trailer")!), messages };
  writeFileSync(`${OUT}${version}.json`, JSON.stringify(out));
  console.log(version, Object.keys(fields).length, "fields", Object.keys(messages).length, "messages");
}

convert("FIX.4.0", "FIX40.xml");
convert("FIX.4.1", "FIX41.xml");
convert("FIX.4.2", "FIX42.xml");
convert("FIX.4.3", "FIX43.xml");
convert("FIX.4.4", "FIX44.xml");
convert("FIX.5.0SP2", "FIX50SP2.xml", "FIXT11.xml");
