import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync, strFromU8 } from 'fflate';
import { writeDocx } from '../src/docx/writer.ts';
import type { Doc } from '../src/convert/ir.ts';

const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

test('writeDocx: package parts, styles from template, lists, links, callout, footnote', () => {
  const doc: Doc = {
    title: 'T & <x>',
    blocks: [
      { kind: 'p', style: 'H1', runs: [{ text: 'Head' }] },
      { kind: 'p', style: 'Body', runs: [{ text: 'a', bold: true }, { text: 'url', link: 'https://e.org/?a=1&b=2' }, { text: 'int', fakeLink: true }, { text: '', footnote: [{ kind: 'p', style: 'Body', runs: [{ text: 'fn' }] }] }] },
      { kind: 'p', style: 'Body', runs: [{ text: 'one' }], list: { ordered: true, level: 0, listId: 1 } },
      { kind: 'p', style: 'Body', runs: [{ text: 'b' }], list: { ordered: false, level: 1, listId: 2 } },
      { kind: 'hr' },
      { kind: 'p', style: 'Body', runs: [{ text: 'two' }], list: { ordered: true, level: 0, listId: 3 } },
      { kind: 'callout', color: '086DDD', title: [{ text: '', image: { data: png, type: 'png', width: 11, height: 11 } }, { text: 'Note', bold: true }],
        body: [{ kind: 'p', style: 'Body', runs: [{ text: 'x' }] }, { kind: 'callout', color: 'E93147', body: [{ kind: 'p', style: 'Body', runs: [{ text: 'nested' }] }] }] },
    ],
  };
  const files = unzipSync(writeDocx(doc));
  for (const p of ['[Content_Types].xml', 'word/document.xml', 'word/styles.xml', 'word/numbering.xml', 'word/footnotes.xml', 'word/media/image1.png'])
    assert.ok(files[p], p);
  const d = strFromU8(files['word/document.xml']);
  const s = strFromU8(files['word/styles.xml']);
  const n = strFromU8(files['word/numbering.xml']);
  assert.match(d, /<w:pStyle w:val="Title"\/><\/w:pPr><w:r><w:t xml:space="preserve">T &amp; &lt;x&gt;/);
  assert.match(d, /<w:pStyle w:val="Heading"\/>/);
  assert.match(s, /w:styleId="Heading"><w:name w:val="Heading"\/>/);
  assert.doesNotMatch(s, /<w:name w:val="Body"\/>/); // Body must be Word's Normal
  assert.match(s, /<w:name w:val="Inline code"\/>/);
  assert.match(s, /<w:name w:val="Heading 4"\/>/); // fallback, the template lacks it
  assert.match(s, /<w:name w:val="Heading 3 Bold"\/>.*?<w:b w:val="1"\/>/);
  assert.match(d, /<w:hyperlink r:id="rIdLink1">/);
  assert.match(strFromU8(files['word/_rels/document.xml.rels']), /Target="https:\/\/e.org\/\?a=1&amp;b=2" TargetMode="External"/);
  assert.match(d, /<w:footnoteReference w:id="1"\/>/);
  // Second numbered list restarts with its own num and a startOverride.
  const numIds = [...d.matchAll(/<w:numId w:val="(\d+)"\/>/g)].map((m) => Number(m[1]));
  assert.equal(new Set(numIds).size, 3);
  assert.match(n, /<w:num w:numId="1001">.*?<w:startOverride w:val="1"\/>/);
  // Callout: one table with a tinted cell; nested callout flattened (no nested table).
  assert.equal((d.match(/<w:tbl>/g) ?? []).length, 1);
  assert.match(d, /w:fill="E6F0FC"/);
  assert.match(d, /<w:left w:val="single" w:sz="18" w:space="8" w:color="E93147"\/>/);
});
