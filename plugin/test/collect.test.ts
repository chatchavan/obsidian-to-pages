import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLinks, Resolver } from '../src/core/links.ts';
import { collect } from '../src/core/collect.ts';

test('parseLinks: wikilinks, embeds, aliases, subpaths, md links; ignores code and URLs', () => {
  const md = [
    '---', 'up: "[[Front]]"', '---',
    '[[A]] ![[B#Head]] [[C|alias]] [[#Local]] [[D#^blk|x]]',
    '`[[InCode]]`', '```', '[[InFence]]', '```',
    '[t](E%20F.md) ![i](img.png) [u](https://x.org/a.md)',
  ].join('\n');
  assert.deepEqual(parseLinks(md), [
    { target: 'A', subpath: '', embed: false },
    { target: 'B', subpath: 'Head', embed: true },
    { target: 'C', subpath: '', embed: false },
    { target: '', subpath: 'Local', embed: false },
    { target: 'D', subpath: '^blk', embed: false },
    { target: 'E F.md', subpath: '', embed: false },
    { target: 'img.png', subpath: '', embed: true },
  ]);
});

test('Resolver: by name, by path, ambiguity prefers same folder then shortest path', () => {
  const r = new Resolver(['x/N.md', 'y/z/N.md', 'y/M.md', 'a/pic.png']);
  assert.equal(r.resolve('M', 'x/S.md'), 'y/M.md');
  assert.equal(r.resolve('pic.png', 'x/S.md'), 'a/pic.png');
  assert.equal(r.resolve('N', 'y/z/S.md'), 'y/z/N.md');
  assert.equal(r.resolve('N', 'q/S.md'), 'x/N.md');
  assert.equal(r.resolve('z/N', 'q/S.md'), 'y/z/N.md');
  assert.equal(r.resolve('nope', 'q/S.md'), null);
});

test('collect: embeds recursive at no cost, links limited by depth', async () => {
  const files: Record<string, string> = {
    'S.md': '![[E1]] [[L1]]',
    'E1.md': '![[E2]] [[L2]]',
    'E2.md': '![[img.png]]',
    'L1.md': '![[E3]] [[L3]]',
    'E3.md': 'x', 'L2.md': '', 'L3.md': '', 'img.png': '',
  };
  const vault = { paths: Object.keys(files), read: async (p: string) => files[p] };
  const names = async (linkDepth: number) =>
    (await collect(vault, 'S.md', { linkDepth, attachments: true })).files.map((f) => `${f.depth}${f.path}`).sort();
  assert.deepEqual(await names(0), ['0E1.md', '0E2.md', '0S.md', '0img.png']);
  assert.deepEqual(await names(1), ['0E1.md', '0E2.md', '0S.md', '0img.png', '1E3.md', '1L1.md', '1L2.md']);
  assert.deepEqual(await names(2), ['0E1.md', '0E2.md', '0S.md', '0img.png', '1E3.md', '1L1.md', '1L2.md', '2L3.md']);
});

import { rewriteLinks, withSuffix } from '../src/core/rewrite.ts';
import { planCopy } from '../src/core/collect.ts';

test('planCopy: flat, suffixed, unique names', () => {
  const f = (path: string) => ({ path, depth: 0, reason: 'link' as const, via: null, isNote: path.endsWith('.md') });
  const { items } = planCopy([f('a/N.md'), f('b/N.md'), f('c/img.png')], 'dest', ' (copy)');
  assert.deepEqual(items.map((i) => i.to), ['dest/N (copy).md', 'dest/N (copy) 2.md', 'dest/img (copy).png']);
  assert.equal(withSuffix('x/y.z.md', ' (c)'), 'x/y.z (c).md');
});

test('rewriteLinks: copied targets renamed, display text kept, code untouched', () => {
  const paths = ['src/S.md', 'k/K.md', 'k/img.png', 'o/Other.md'];
  const r = new Resolver(paths);
  const renamed = new Map([['src/S.md', 'd/S (copy).md'], ['k/K.md', 'd/K (copy).md'], ['k/img.png', 'd/img (copy).png']]);
  const md = '[[K]] [[K|al]] [[K#H]] ![[K]] ![[img.png|200]] [[Other]] `[[K]]` [t](../k/K.md) [o](../o/Other.md) [s](<../k/K.md#H>)';
  assert.equal(rewriteLinks(md, 'src/S.md', r, renamed),
    '[[K (copy)|K]] [[K (copy)|al]] [[K (copy)#H|K > H]] ![[K (copy)]] ![[img (copy).png|200]] [[Other]] `[[K]]` [t](K%20(copy).md) [o](o/Other.md) [s](<K (copy).md#H>)');
});
