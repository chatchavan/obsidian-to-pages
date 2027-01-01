import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser } from 'linkedom';
import { imageLabel, leftOutText, localImagesMd } from '../src/bridge/local-media.ts';
import { htmlToRtf, toAppleHtml } from '../src/bridge/rich-copy.ts';
import { binaryPlist, splitPictures, withoutPictures } from '../src/bridge/web-archive.ts';

const host = (html: string) => new DOMParser().parseFromString(`<html><body><main>${html}</main></body></html>`, 'text/html').querySelector('main') as unknown as Element;
const PATHS = /\/Users\/|app:|capacitor:|file:|blob:|Secret/;
const LOCAL = 'app://1a2b/Users/someone/Secret%20folder/Vault/pic.png?17';
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
// toAppleHtml returned a plain string before the fix, so these checks also fail on the old code as written.
const apple = (html: string) => { const r = toAppleHtml(host(html)) as unknown; return (typeof r === 'string' ? { html: r, leftOut: { images: 0, media: 0 } } : r) as { html: string; leftOut: { images: number; media: number } }; };

test('no local path in HTML or RTF; web and data images stay', async () => {
  const r = apple(`<div><p>a <span class="internal-embed image-embed" src="Secret/pic.png" alt="Secret/pic.png"><img src="${LOCAL}" alt="Secret/pic.png"></span> b</p>
    <p><img src="file:///Users/someone/x.png"></p><p><img src="capacitor://localhost/_capacitor_file_/Users/someone/x.png"></p><p><img src="/Users/someone/x.png"></p>
    <p><a href="${LOCAL}"><img src="${LOCAL}"></a></p><p><a href="/Users/someone/x.pdf">doc</a></p>
    <p><img src="https://e.org/w.png" srcset="${LOCAL} 2x"></p><p><img src="${PNG}" width="300" alt="Chart"></p></div>`);
  assert.doesNotMatch(r.html, PATHS);
  assert.deepEqual(r.leftOut, { images: 5, media: 0 });
  assert.match(r.html, /<img src="https:\/\/e\.org\/w\.png">/);
  assert.ok(r.html.includes(`<img src="${PNG}" width="300" alt="Chart">`));
  assert.match(r.html, /<div>a b<\/div>/);
  assert.match(r.html, /<div>doc<\/div>/);
  const rtf = await htmlToRtf(r.html);
  assert.doesNotMatch(rtf, PATHS);
  assert.ok(!rtf.includes('base64'));
});

test('video, audio, iframes and PDFs are left out and counted once', () => {
  const r = apple(`<div><p>x</p><p><span class="internal-embed video-embed" src="Secret/v.mp4"><video src="${LOCAL}" poster="${LOCAL}"><source src="${LOCAL}"></video></span></p>
    <p><audio src="${LOCAL}"></audio></p><div><div class="internal-embed pdf-embed" src="Secret/d.pdf"><iframe src="${LOCAL}"></iframe><canvas></canvas></div></div></div>`);
  assert.doesNotMatch(r.html, PATHS);
  assert.doesNotMatch(r.html, /<(video|audio|iframe|canvas|source)/);
  assert.equal(r.leftOut.media, 3);
});

test('notice text', () => {
  assert.equal(leftOutText({ images: 0, media: 0 }), '');
  assert.equal(leftOutText({ images: 1, media: 0 }), '1 image not copied');
  assert.equal(leftOutText({ images: 2, media: 0 }), '2 images not copied');
  assert.equal(leftOutText({ images: 1, media: 1 }), '2 images or media files not copied');
  assert.equal(leftOutText({ images: 0, media: 1 }), '1 image or media file not copied');
});

test('placeholder for an image that failed never shows its path', () => {
  const label = (html: string) => imageLabel(host(html).querySelector('img')!);
  assert.equal(label(`<img src="${LOCAL}">`), 'pic.png');
  assert.equal(label(`<img src="${LOCAL}" alt="">`), 'pic.png');
  assert.equal(label(`<img src="${LOCAL}" alt="/Users/someone/pic.png">`), 'pic.png');
  assert.equal(label(`<img src="${LOCAL}" alt="A chart">`), 'A chart');
});

test('Markdown source: local image paths become file names', () => {
  const t = (md: string, want: string) => assert.equal(localImagesMd(md), want, md);
  t('![a](file:///Users/someone/My%20pics/x%20y.png "t") b', '![a](x%20y.png "t") b');
  t('![a|300](</Users/someone/My pics/x.png>)', '![a|300](x.png)');
  t(`[![a](${LOCAL})](https://e.org)`, '[![a](pic.png)](https://e.org)');
  t('<img src="file:///Users/someone/x.png" width="3"> <video src=\'/Users/someone/v.mp4\'></video>', '<img src="x.png" width="3"> <video src="v.mp4"></video>');
  t('![a][p] ![q]\n\n[p]: file:///Users/someone/x.png\n[q]: </Users/someone/y.png> "t"', '![a][p] ![q]\n\n[p]: x.png\n[q]: y.png "t"');
  for (const same of ['![[Folder/pic.png|300]]', '![a](Folder/x.png)', '![a](https://e.org/x.png)', '![a](<My pics/x.png>)', '`![a](file:///Users/someone/x.png)`', '[a](file:///Users/someone/x.pdf)', '<img src="https://e.org/a,b.png">', '[r]: https://e.org']) t(same, same);
});

test('web archive: pictures travel as files, the HTML flavor has placeholders and no data: URIs', async () => {
  const P2 = 'data:image/jpeg;base64,/9j/4AAQ';
  const html = `<div>é <img src="${PNG}" width="300" alt="a &gt; b.png"></div><div><img src="${P2}" alt="photo.webp"><img src="${PNG}" alt="again.png"></div><img src="https://e.org/w.png">`;
  let n = 0;
  const r = splitPictures(html, () => `u${++n}`);
  assert.equal(r.html, '<div>é [image: a &gt; b.png]</div><div>[image: photo.webp][image: again.png]</div><img src="https://e.org/w.png">');
  const bin = await binaryPlist(r.archive!);
  assert.equal(Buffer.from(bin.slice(0, 8)).toString(), 'bplist00');
  const sub = [...r.archive!.matchAll(/<data>([^<]*)<\/data>/g)].map((m) => m[1]);
  assert.deepEqual(sub.slice(1), ['iVBORw0KGgo=', '/9j/4AAQ']); // the repeated picture is stored once
  const main = Buffer.from(sub[0], 'base64').toString('utf8');
  assert.match(main, /é <img src="webkit-fake-url:\/\/u1\/a%20gt%20b\.png" width="300"/);
  assert.match(main, /webkit-fake-url:\/\/u2\/photo\.jpg/);
  assert.match(main, /https:\/\/e\.org\/w\.png/);
  assert.ok(!main.includes('data:'));
  assert.doesNotMatch(main + r.html, PATHS);
  assert.equal(withoutPictures(html), '<div>é </div><div></div><img src="https://e.org/w.png">');
});

test('no pictures: no web archive, HTML unchanged', () => {
  const html = '<div>a <img src="https://e.org/w.png"></div>';
  assert.deepEqual(splitPictures(html), { html });
});
