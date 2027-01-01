import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser } from 'linkedom';
import { countAppLinks, countAppLinksMd, isAppLink, unlinkAppLinks, unlinkAppLinksMd } from '../src/core/app-links.ts';
import { toAppleHtml } from '../src/bridge/rich-copy.ts';

const H = 'hook://file/a1?p=aG9tZS9wcm9qZWN0cw==&n=x';
const host = (html: string) => new DOMParser().parseFromString(`<html><body><main>${html}</main></body></html>`, 'text/html').querySelector('main') as unknown as Element;
const count = (html: string) => countAppLinks(host(html));
const unlink = (html: string) => { const h = host(html); unlinkAppLinks(h); return h.innerHTML; };
const a = (text: string, href = H) => `<a class="external-link" href="${href.replace(/&/g, '&amp;')}">${text}</a>`;

test('app link schemes', () => {
  for (const u of [H, 'obsidian://open?vault=x', 'message://%3cabc%3e', 'message:%3cabc%3e', 'kmtrigger://m=x', 'file:///Users/x', 'HOOK://x']) assert.ok(isAppLink(u), u);
  for (const u of ['https://e.org/?u=hook://x', 'mailto:a@b.c', 'Folder/Note', '#fn-1', '', null]) assert.ok(!isAppLink(u), String(u));
});

test('HTML: count', () => {
  assert.equal(count(`<p>${a('x')} ${a('web', 'https://e.org')} ${a('o', 'obsidian://open')} bare ${H.replace('&', '&amp;')}.</p>`), 3);
  assert.equal(count(`<p>${a(H.replace('&', '&amp;'))}</p>`), 1); // <hook://…>: one link, not also its text
  assert.equal(count(`<p>${a('web', 'https://e.org')} https://e.org/?u=hook://x <code>hook://file/x</code></p><pre class="frontmatter">hook://x</pre>`), 0);
});

test('HTML: keep only the text', () => {
  assert.equal(unlink(`<p>A ${a('<strong>b</strong> c')} d ${a('web', 'https://e.org')}</p>`), `<p>A <strong>b</strong> c d ${a('web', 'https://e.org')}</p>`);
  assert.equal(unlink(`<p>before ${a('📄')} after</p>`), '<p>before after</p>');
  assert.equal(unlink(`<p>see ${a('📄')}.</p>`), '<p>see.</p>');
  assert.equal(unlink(`<p>${a('📂')} ${a('name')}</p>`).replace('> ', '>'), '<p>name</p>');
  assert.equal(unlink(`<p>one<br>${a('📄')}<br>two</p>`), '<p>one<br>two</p>');
  assert.equal(unlink(`<p>one<br>${a('📄')}</p>`), '<p>one</p>');
  assert.equal(unlink(`<p>url ${H.replace('&', '&amp;')}, end</p>`), '<p>url, end</p>');
  assert.equal(unlink(`<p>x ${a(H.replace('&', '&amp;'))}</p>`), '<p>x</p>');
  assert.equal(unlink(`<p>${a('<img src="i.png">')}</p>`), '<p><img src="i.png"></p>');
});

test('HTML: lines left empty go, others stay', () => {
  assert.equal(unlink(`<ul><li>${a('📂')}</li><li>b</li></ul>`), '<ul><li>b</li></ul>');
  assert.equal(unlink(`<p>x</p><ul><li><span class="list-bullet"></span><strong>${a('📂')}</strong></li></ul>`), '<p>x</p>');
  assert.equal(unlink(`<ul><li>${a('📂')}<ul><li>child</li></ul></li></ul>`), '<ul><li><ul><li>child</li></ul></li></ul>');
  assert.equal(unlink(`<table><tbody><tr><td>${a('📂')}</td><td>b</td></tr></tbody></table>`), '<table><tbody><tr><td></td><td>b</td></tr></tbody></table>');
});

test('HTML: nothing changes without app links', () => {
  const html = `<p>a  b <br> ${a('🌐', 'https://e.org')} </p><ul><li></li></ul><pre><code>${H}</code></pre>`;
  assert.equal(unlink(html), host(html).innerHTML);
});

test('rich copy after unlinking has no hook links', () => {
  const h = host(`<div><p>${a('doc')} and ${a('web', 'https://e.org')}</p></div>`);
  unlinkAppLinks(h);
  assert.equal(toAppleHtml(h).html, '<div>doc and <a href="https://e.org">web</a></div>');
});

test('Markdown: keep only the text', () => {
  const t = (md: string, want: string, n: number) => {
    assert.equal(unlinkAppLinksMd(md), want, md);
    assert.equal(countAppLinksMd(md), n, md);
    assert.equal(countAppLinksMd(unlinkAppLinksMd(md)), 0, md);
  };
  t(`A [b **c**](${H}) d [w](https://e.org) [[Note]]`, 'A b **c** d [w](https://e.org) [[Note]]', 1);
  t(`[two\nlines](${H})`, 'two\nlines', 1);
  t(`[a [b] c](<file:///Users/x/My File (1).pdf> "t")`, 'a [b] c', 1);
  t(`[f](file:///Users/x/a(1).pdf) g`, 'f g', 1);
  t(`before [📄](${H}) after **[📂](${H})**.`, 'before after.', 2);
  t(`- [📂](${H})\n- [ ] [📂](${H})\n- [📂](${H}) [name](${H})\n- b`, '- name\n- b', 4);
  t(`- [📂](${H})\n\t- child`, '- \n\t- child', 1);
  t(`> [📄](${H})\n> text`, '> text', 1);
  t(`<${H}> and ${H}, end`, 'and, end', 2);
  t(`<a href="${H}">x</a>`, 'x', 1);
  t(`[x][1] [1] [y][2]\n\n[1]: ${H}\n[2]: https://e.org\n`, 'x 1 [y][2]\n\n[2]: https://e.org\n', 2);
  t(`text[^1]\n\n[^1]: ${H} here`, 'text[^1]\n\n[^1]: here', 1);
  t(`%% [c](${H}) %%`, '%% c %%', 1);
  t(`---\nlink: "[p](${H})"\nurl: ${H}\nurls:\n  - ${H}\n  - b\n---\nx`, '---\nlink: "p"\nurl:\nurls:\n  - b\n---\nx', 3);
  t(`[![i](pic.png)](${H})`, '![i](pic.png)', 1);
});

test('Markdown: code, images and web links are left alone', () => {
  const md = `\`${H}\` \`\`[x](${H})\`\`\n\n\`\`\`\n[x](${H})\n\`\`\`\n![i](file:///a.png) [w](https://e.org/?u=hook://x) https://e.org/?u=hook://x\n- \n`;
  assert.equal(unlinkAppLinksMd(md), md);
  assert.equal(countAppLinksMd(md), 0);
});
