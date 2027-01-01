import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { strFromU8, unzipSync, zipSync } from 'fflate';
import { LinkError, packIwa, prepareLinks, restoreLinks, unpackIwa, withoutAppLinks } from '../src/pages-links.ts';
import { restoreLinksInFile } from '../src/pages.ts';
import { writeDocx } from '../src/docx/writer.ts';
import type { Doc } from '../src/convert/ir.ts';

const HOOK = 'hook://file/a1?p=aG9tZS9wcm9qZWN0cw==&n=x';
const WEB = 'https://e.org/';
const p = (...links: string[]) => ({ kind: 'p' as const, style: 'Body' as const, runs: links.map((link) => ({ text: 't', link })) });
const doc: Doc = {
  title: 'T',
  blocks: [
    p(HOOK, WEB, 'obsidian://open?vault=x'),
    { kind: 'callout', color: '086DDD', title: [{ text: 'c', link: 'message://%3ca%3e' }], body: [p('kmtrigger://m=x')] },
    { kind: 'table', align: ['left'], rows: [{ header: false, cells: [[p(HOOK)]] }] },
    { kind: 'p', style: 'Body', runs: [{ text: '', footnote: [p('file:///Users/someone/x')] }] },
  ],
};

// A small stand-in for a saved .pages file: one archive per link, as in Pages 16.
const cat = (...x: (Uint8Array | number[])[]) => Buffer.concat(x.map((b) => Buffer.from(b)));
const vi = (n: number): number[] => (n < 128 ? [n] : [(n & 127) | 128, ...vi(n >> 7)]);
const str = (no: number, s: string | Buffer) => cat(vi(no * 8 + 2), vi(Buffer.from(s).length), Buffer.from(s));
const num = (no: number, n: number) => cat(vi(no * 8), vi(n));
const archive = (id: number, type: number, ...messages: Buffer[]) => {
  const info = cat(num(1, id), ...messages.map((m) => str(2, cat(num(1, type), str(2, Buffer.from([1, 0, 5])), num(3, m.length)))));
  return cat(vi(info.length), info, ...messages);
};
const hyperlink = (url: string) => cat(str(1, str(1, '00000000-0000')), str(2, url));
const pages = (urls: string[], extra: Record<string, Uint8Array> = {}) => zipSync({
  'Index/Document.iwa': packIwa(cat(archive(1, 10000, Buffer.alloc(70000, 65)), ...urls.map((u, i) => archive(200 + i, 2032, hyperlink(u))), archive(999, 2001, str(3, 'end')))),
  'Index/Tables/DataList.iwa': packIwa(archive(5, 2032, hyperlink(urls[0]), hyperlink(WEB))),
  'Data/image1.png': new Uint8Array([1, 2, 3]), 'preview.jpg': new Uint8Array([4]), ...extra,
}, { level: 0 });
const iwa = (b: Uint8Array, name = 'Index/Document.iwa') => unpackIwa(unzipSync(b)[name]);

test('docx: app links get made-up https addresses, file links become text, web links stay', () => {
  const r = prepareLinks(doc, 'id');
  const rels = strFromU8(unzipSync(writeDocx(r.doc))['word/_rels/document.xml.rels']);
  assert.doesNotMatch(rels, /(hook|obsidian|message|kmtrigger|file):\/\//);
  assert.match(rels, /Target="https:\/\/e\.org\/"/);
  assert.equal(r.fileLinks, 1);
  assert.deepEqual([...r.links.values()], [HOOK, 'obsidian://open?vault=x', 'message://%3ca%3e', 'kmtrigger://m=x']); // HOOK once
  for (const made of r.links.keys()) assert.ok(rels.includes(`"${made}"`), made);
  assert.equal((doc.blocks[0] as ReturnType<typeof p>).runs[0].link, HOOK); // the input is not changed
  assert.ok(!JSON.stringify(withoutAppLinks(doc)).includes('://') || JSON.stringify(withoutAppLinks(doc)).match(/\w+:\/\//g)!.every((x) => x === 'https://'));
});

test('addresses with characters a URL may not have are encoded', () => {
  assert.deepEqual([...prepareLinks({ title: '', blocks: [p('obsidian://open?file=é ü 😀')] }).links.values()], ['obsidian://open?file=%C3%A9%20%C3%BC%20%F0%9F%98%80']);
});

test('pages file: every made-up address is replaced, shorter or much longer, and the rest is unchanged', () => {
  const long = `hook://file/${'x'.repeat(300)}`;
  const { links } = prepareLinks({ title: '', blocks: [p(HOOK, 'hook://a', long)] }, 'id');
  const made = [...links.keys()];
  const out = restoreLinks(pages([...made, WEB]), links);
  assert.ok(iwa(out).equals(iwa(pages([HOOK, 'hook://a', long, WEB]))));
  assert.ok(iwa(out, 'Index/Tables/DataList.iwa').equals(iwa(pages([HOOK]), 'Index/Tables/DataList.iwa')));
  assert.deepEqual(Object.keys(unzipSync(out)), Object.keys(unzipSync(pages([WEB]))));
  assert.deepEqual([...unzipSync(out)['Data/image1.png']], [1, 2, 3]);
});

test('pages file: a missing or unexpected address is an error', () => {
  const { links } = prepareLinks({ title: '', blocks: [p(HOOK, 'hook://b')] }, 'id');
  const [a, b] = links.keys();
  assert.throws(() => restoreLinks(pages([a]), links), LinkError); // Pages lost one
  assert.throws(() => restoreLinks(pages([a, b, a.replace(/1$/, '9')]), links), LinkError);
  assert.throws(() => restoreLinks(pages([a, b], { 'Metadata/x.plist': Buffer.from(a) }), links), LinkError);
  assert.throws(() => restoreLinks(new Uint8Array([1, 2]), links), LinkError);
});

test('file on disk: replaced, or removed if that fails', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'otp-test-'));
  try {
    const { links } = prepareLinks({ title: '', blocks: [p(HOOK)] }, 'id');
    const f = path.join(dir, 'a.pages');
    await fs.writeFile(f, pages([...links.keys()]));
    await restoreLinksInFile(f, links);
    assert.ok(iwa(await fs.readFile(f)).includes(HOOK));
    await fs.writeFile(f, pages([WEB]));
    await assert.rejects(restoreLinksInFile(f, links), LinkError);
    assert.deepEqual(await fs.readdir(dir), []);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('Snappy: copies, also overlapping ones', () => {
  const block = Buffer.from([11, 2 << 2, 97, 98, 99, ((8 - 1) << 2) | 2, 3, 0]); // "abc" + 8 bytes from 3 back
  assert.equal(unpackIwa(cat([0, block.length, 0, 0], block)).toString(), 'abcabcabcab');
  const short = Buffer.from([7, 2 << 2, 97, 98, 99, 1, 3]); // type 1: 4 bytes from 3 back
  assert.equal(unpackIwa(cat([0, short.length, 0, 0], short)).toString(), 'abcabca');
  assert.throws(() => unpackIwa(Buffer.from([0, 3, 0, 0, 4, (4 - 1) << 2 | 2, 9])), LinkError);
});
