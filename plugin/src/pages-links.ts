// App links (hook://, obsidian://, …) in Pages documents. Pages drops them when it imports a .docx, but keeps and
// opens them in a .pages file. So the .docx gets a made-up https:// address per link, and the original goes into
// the saved .pages file. Pages refuses file:// links everywhere (TSWPHyperlinkField's list of invalid schemes:
// file, keynote, data), so those become plain text. Pure, except for Node's Buffer.
//
// A .pages file is a zip; Index/*.iwa hold protobuf objects in blocks of 00 + 3-byte length + raw Snappy. An
// object is a length, an ArchiveInfo (field 2: one MessageInfo per message, with its length in field 3) and the
// messages. In a hyperlink (type 2032) field 2 is the URL.
import { unzipSync, zipSync, type Zippable } from 'fflate';
import { isAppLink } from './core/app-links.ts';
import type { Block, Doc, Run } from './convert/ir.ts';

const HOST = 'obsidian-to-pages.invalid';

/** The links could not be put into the .pages file. */
export class LinkError extends Error {}

/** Copy of `doc` with every link address changed by `fn`; undefined makes it plain text. */
function mapLinks(doc: Doc, fn: (url: string) => string | undefined): Doc {
  const run = (r: Run): Run => {
    const out = { ...r };
    if (r.link) { const to = fn(r.link); if (to) out.link = to; else delete out.link; }
    if (r.footnote) out.footnote = r.footnote.map(block);
    return out;
  };
  const block = (b: Block): Block => {
    if (b.kind === 'p') return { ...b, runs: b.runs.map(run) };
    if (b.kind === 'table') return { ...b, rows: b.rows.map((r) => ({ ...r, cells: r.cells.map((c) => c.map(block)) })) };
    if (b.kind === 'callout') return { ...b, title: b.title?.map(run), body: b.body.map(block) };
    return b;
  };
  return { ...doc, blocks: doc.blocks.map(block) };
}

export interface PreparedLinks {
  doc: Doc;
  /** Made-up address in the .docx → original address. */
  links: Map<string, string>;
  /** Number of file:// links that became plain text. */
  fileLinks: number;
}

export function prepareLinks(doc: Doc, id = Math.random().toString(36).slice(2)): PreparedLinks {
  const byUrl = new Map<string, string>();
  let fileLinks = 0;
  const out = mapLinks(doc, (url) => {
    if (!isAppLink(url)) return url;
    if (/^\s*file:/i.test(url)) { fileLinks++; return undefined; }
    const clean = url.trim().replace(/[^\x21-\x7e]+/gu, encodeURIComponent);
    if (!byUrl.has(clean)) byUrl.set(clean, `https://${HOST}/${id}/${byUrl.size + 1}`);
    return byUrl.get(clean);
  });
  return { doc: out, links: new Map([...byUrl].map(([url, made]) => [made, url])), fileLinks };
}

export function withoutAppLinks(doc: Doc): Doc {
  return mapLinks(doc, (url) => (isAppLink(url) ? undefined : url));
}

/** Puts the original addresses into a saved .pages file. Throws `LinkError` unless every made-up one was replaced. */
export function restoreLinks(pages: Uint8Array, links: Map<string, string>): Uint8Array {
  const found = new Set<string>();
  try {
    const files = unzipSync(pages);
    const out: Zippable = {};
    for (const [name, data] of Object.entries(files)) {
      let result: Uint8Array = data;
      if (/^Index\/.*\.iwa$/.test(name)) {
        const plain = unpackIwa(data);
        if (plain.includes(HOST)) {
          const patched = patchObjects(plain, links, found);
          if (patched.includes(HOST)) throw new LinkError(`unexpected link in ${name}`);
          result = packIwa(patched);
        }
      } else if (!name.startsWith('Data/') && Buffer.from(data).includes(HOST)) throw new LinkError(`unexpected link in ${name}`);
      out[name] = [result, { level: 0 }]; // Pages stores its files uncompressed
    }
    if (found.size !== links.size) throw new LinkError(`${links.size - found.size} of ${links.size} links not found`);
    return zipSync(out);
  } catch (e) {
    throw e instanceof LinkError ? e : new LinkError((e as Error).message);
  }
}

// ---------- protobuf ----------

interface Field { no: number; wire: number; start: number; valueStart: number; end: number; value: number }

function readVarint(b: Uint8Array, at: number): [value: number, next: number] {
  let value = 0, factor = 1;
  for (;;) {
    if (at >= b.length) throw new LinkError('truncated data');
    const c = b[at++];
    value += (c & 0x7f) * factor;
    factor *= 128;
    if (c < 0x80) return [value, at];
  }
}

function varint(n: number): Buffer {
  const out: number[] = [];
  while (n >= 0x80) { out.push((n % 128) | 0x80); n = Math.floor(n / 128); }
  return Buffer.from([...out, n]);
}

function fields(b: Uint8Array): Field[] {
  const out: Field[] = [];
  for (let i = 0; i < b.length;) {
    const start = i;
    const [key, a] = readVarint(b, i);
    const wire = key & 7;
    let valueStart = a, end: number, value = 0;
    if (wire === 0) [value, end] = readVarint(b, a);
    else if (wire === 1) end = a + 8;
    else if (wire === 5) end = a + 4;
    else if (wire === 2) { const [n, s] = readVarint(b, a); valueStart = s; end = s + n; } else throw new LinkError(`wire type ${wire}`);
    if (end > b.length) throw new LinkError('truncated data');
    out.push({ no: key >>> 3, wire, start, valueStart, end, value });
    i = end;
  }
  return out;
}

const bytesField = (no: number, value: Uint8Array) => Buffer.concat([varint(no * 8 + 2), varint(value.length), value]);

/** `b` with some of its fields replaced. */
function replaceFields(b: Uint8Array, fn: (f: Field) => Uint8Array | undefined): Buffer {
  return Buffer.concat(fields(b).map((f) => fn(f) ?? b.subarray(f.start, f.end)));
}

function patchObjects(data: Buffer, links: Map<string, string>, found: Set<string>): Buffer {
  const out: Uint8Array[] = [];
  for (let i = 0; i < data.length;) {
    const [n, infoStart] = readVarint(data, i);
    const info = data.subarray(infoStart, infoStart + n);
    let at = infoStart + n;
    const messages: Uint8Array[] = [];
    const newInfo = replaceFields(info, (f) => {
      if (f.no !== 2) return undefined;
      const mi = info.subarray(f.valueStart, f.end);
      const length = fields(mi).find((x) => x.no === 3)?.value ?? 0;
      let message: Uint8Array = data.subarray(at, at + length);
      if (message.length !== length) throw new LinkError('truncated data');
      at += length;
      if ((message as Buffer).includes(HOST)) {
        const old = message;
        message = replaceFields(old, (x) => {
          const url = x.no === 2 && x.wire === 2 ? Buffer.from(old.subarray(x.valueStart, x.end)).toString('latin1') : '';
          const to = links.get(url);
          if (!to) return undefined;
          found.add(url);
          return bytesField(2, Buffer.from(to, 'latin1'));
        });
      }
      messages.push(message);
      if (message.length === length) return undefined;
      return bytesField(2, replaceFields(mi, (x) => (x.no === 3 ? Buffer.concat([varint(3 * 8), varint(message.length)]) : undefined)));
    });
    out.push(varint(newInfo.length), newInfo, ...messages);
    i = at;
  }
  return Buffer.concat(out);
}

// ---------- IWA blocks and Snappy ----------

export function unpackIwa(b: Uint8Array): Buffer {
  const out: Uint8Array[] = [];
  for (let i = 0; i < b.length;) {
    if (b[i] !== 0) throw new LinkError(`block type ${b[i]}`);
    const n = b[i + 1] | (b[i + 2] << 8) | (b[i + 3] << 16);
    out.push(unsnappy(b.subarray(i + 4, i + 4 + n)));
    i += 4 + n;
  }
  return Buffer.concat(out);
}

/** Snappy allows blocks without compression: one literal per 64 KB. */
export function packIwa(data: Uint8Array): Buffer {
  const out: Uint8Array[] = [];
  for (let i = 0; i < data.length; i += 65536) {
    const part = data.subarray(i, i + 65536);
    const last = part.length - 1;
    const block = Buffer.concat([varint(part.length), Buffer.from([61 << 2, last & 255, last >> 8]), part]);
    out.push(Buffer.from([0, block.length & 255, (block.length >> 8) & 255, block.length >> 16]), block);
  }
  return Buffer.concat(out);
}

function unsnappy(b: Uint8Array): Uint8Array {
  const [size, start] = readVarint(b, 0);
  const out = new Uint8Array(size);
  let i = start, o = 0;
  while (i < b.length) {
    const tag = b[i++];
    const type = tag & 3;
    if (type === 0) {
      let n = tag >> 2;
      if (n >= 60) {
        const extra = n - 59;
        n = 0;
        for (let k = 0; k < extra; k++) n += b[i++] * 256 ** k;
      }
      n++;
      if (o + n > size || i + n > b.length) throw new LinkError('damaged data');
      out.set(b.subarray(i, i + n), o);
      i += n;
      o += n;
    } else {
      let n: number, offset: number;
      if (type === 1) { n = ((tag >> 2) & 7) + 4; offset = ((tag >> 5) << 8) | b[i++]; } else {
        n = (tag >> 2) + 1;
        offset = b[i] | (b[i + 1] << 8);
        i += 2;
        if (type === 3) { offset += b[i] * 65536 + b[i + 1] * 16777216; i += 2; }
      }
      if (!offset || offset > o || o + n > size) throw new LinkError('damaged data');
      for (let k = 0; k < n; k++, o++) out[o] = out[o - offset]; // may overlap itself
    }
  }
  if (o !== size) throw new LinkError('damaged data');
  return out;
}
