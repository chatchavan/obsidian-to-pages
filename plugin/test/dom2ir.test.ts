import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { DomToIr } from '../src/convert/dom2ir.ts';
import type { Block, Run } from '../src/convert/ir.ts';

// Just enough browser for the walker. Pictures load asynchronously, as in Obsidian.
before(() => {
  const w = parseHTML('<html><body></body></html>');
  Object.assign(globalThis, {
    Node: w.Node, HTMLElement: w.HTMLElement,
    getComputedStyle: () => ({ color: '', getPropertyValue: () => '' }),
    fetch: async (src: string) => {
      await new Promise((r) => setTimeout(r, 1));
      if (src.includes('broken')) throw new Error('no picture');
      return { blob: async () => new Blob([new Uint8Array([1])], { type: 'image/png' }) };
    },
    createImageBitmap: async () => ({ width: 400, height: 200 }),
  });
});

const img = (name = 'a.png', extra = '') => `<span class="internal-embed image-embed" src="${name}"><img src="app://x/Users/someone/${name}" alt="${name}"${extra}></span>`;
const show = (runs: Run[] = []) => runs.map((r) => (r.image ? `IMG${r.image.width}x${r.image.height}` : r.br ? '/' : r.text)).join('|');
const flat = (b: Block): string[] => (b.kind === 'p' ? [show(b.runs)] : b.kind === 'callout' ? [`callout ${show(b.title)}`, ...b.body.flatMap(flat)] : [b.kind]);
async function ir(html: string): Promise<string[]> {
  const { document } = parseHTML(`<html><body><main>${html}</main></body></html>`);
  return (await new DomToIr(document.querySelector('main') as unknown as HTMLElement).convert('')).blocks.flatMap(flat);
}

test('images alone on their line are kept: first, last, several, with a width', async () => {
  assert.deepEqual(await ir(`<div><p>${img()}</p></div><div><p>text</p></div><div><p>${img()} ${img('b.png')}</p></div><div><p>${img()}<br>${img()}</p></div><div><p>${img('a.png', ' width="300"')}</p></div>`),
    ['IMG300x150', 'text', 'IMG300x150| |IMG300x150', 'IMG300x150|/|IMG300x150', 'IMG300x150']);
  assert.deepEqual(await ir(`<p>${img('a.png', ' width="100"')}</p>`), ['IMG100x50']);
  assert.deepEqual(await ir('<p><img src="https://e.org/w.png"></p>'), ['IMG300x150']);
});

test('images alone in a list item, a callout and an embedded note', async () => {
  assert.deepEqual(await ir(`<ul><li>${img()}</li><li><p>${img()}</p></li></ul>`), ['IMG300x150', 'IMG300x150']);
  assert.deepEqual(await ir(`<div class="callout"><div class="callout-title"><div class="callout-title-inner">T</div></div><div class="callout-content"><p>${img()}</p></div></div>`), ['callout T', 'IMG300x150']);
  assert.deepEqual(await ir(`<p><span class="internal-embed markdown-embed"><div class="markdown-embed-content"><p>${img()}</p></div></span></p>`), ['IMG300x150']);
});

test('a picture that fails leaves its name; empty paragraphs still go', async () => {
  const warn = console.warn;
  console.warn = () => {};
  try { assert.deepEqual(await ir(`<p>${img('broken.png')}</p><p> <br> </p><p></p>`), ['[image: broken.png]']); } finally { console.warn = warn; }
});
