import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DOMParser } from 'linkedom';
import { appleHtmlToMarkdown, isAppleHtml } from '../src/bridge/paste.ts';

// Stand-in for Obsidian's htmlToMarkdown: links, bold, italic, tags stripped.
const inline = (html: string) => html
  .replace(/<a href="([^"]*)">(.*?)<\/a>/g, '[$2]($1)')
  .replace(/<(b|strong)>(.*?)<\/\1>/g, '**$2**')
  .replace(/<(i|em)>(.*?)<\/\1>/g, '*$2*')
  .replace(/<[^>]+>/g, '')
  .replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ');
// linkedom (unlike the browser) only parses whole documents, so wrap fragments.
const wrap = (h: string) => /<html/i.test(h) ? h : `<html><head>${h.match(/<head>(.*?)<\/head>/s)?.[1] ?? ''}</head><body>${h.replace(/<head>.*?<\/head>/s, '')}</body></html>`;
const deps = { parse: (h: string) => new DOMParser().parseFromString(wrap(h), 'text/html') as unknown as Document, inline };
const fixture = (n: string) => readFileSync(new URL(`fixtures/clipboard/${n}`, import.meta.url), 'utf8');
const convert = (h: string) => appleHtmlToMarkdown(h, deps);

// Shape of a real Mail copy (2026-11-29): one <div> per line, <div><br></div> for empty lines,
// a Tab indent as <blockquote style="margin: 0 0 0 40px">, typed "•" bullets.
const MAIL_DIVS = '<head><meta charset="UTF-8"></head>'
  + '<div style="font-family: Helvetica;">First line.</div><div style="font-family: Helvetica;"><br></div>'
  + '<blockquote style="margin: 0px 0px 0px 40px;"><div>Indented line</div><div><a href="https://e.org/?a=1&amp;b=2">Site</a> • more</div><div><br></div>'
  + '<div>Papers:</div><div>• <a href="https://e.org/1">One</a> (2024)</div><div>• Two</div></blockquote>'
  + '<div style="font-family: Helvetica;"><br></div><div style="font-family: Helvetica;"><br></div>'
  + '<div style="font-family: Helvetica;">• Last bullet</div><br class="Apple-interchange-newline">';

test('isAppleHtml: Mail and Cocoa HTML yes, ordinary web HTML no', () => {
  assert.ok(isAppleHtml(MAIL_DIVS));
  assert.ok(isAppleHtml(fixture('notes.html')));
  assert.ok(isAppleHtml(fixture('mail-list.html')));
  assert.ok(!isAppleHtml('<p>Hello <b>web</b></p><ul><li>x</li></ul>'));
});

test('Mail: one line per <div>, one empty line, • → list, Tab indent → quote', () => {
  assert.equal(convert(MAIL_DIVS), [
    'First line.',
    '',
    '> Indented line',
    '> [Site](https://e.org/?a=1&b=2) • more',
    '>',
    '> Papers:',
    '> - [One](https://e.org/1) (2024)',
    '> - Two',
    '',
    '- Last bullet',
  ].join('\n'));
});

test('Mail with Format › Lists', () => {
  assert.equal(convert(fixture('mail-list.html')),
    'Test from apple mail (body text)…\n\n…with an empty line before\n\n- bullet\n- bullet\n- bullet');
});

test('Notes (RTF → Cocoa HTML): Title/Heading/Subheading → H1–H3', () => {
  assert.equal(convert(fixture('notes.html')), [
    '# Test from Notes app (title)', 'body text', '',
    '## Heading', 'body text…', '', '…with an empty line before', '',
    '### Subheading', '- bullet', '- bullet', '- bullet',
  ].join('\n'));
});

test('Pages (RTF → Cocoa HTML, template sizes): Heading/Heading 2/Heading 3 → H1–H3', () => {
  assert.equal(convert(fixture('pages.html')), [
    '# Test from Pages app H1', 'body text', '',
    '## Heading H2', 'body text…', '', '…with an empty line before', '',
    '### HEADING H3', '- bullet', '- bullet', '- bullet',
  ].join('\n'));
});

test('nested and numbered lists', () => {
  const h = '<div>x</div><ul class="MailOutline"><li>a<ul><li>a1</li></ul></li><li>b</li></ul><ol><li>one</li><li>two</li></ol>';
  assert.equal(convert(h), 'x\n- a\n\t- a1\n- b\n1. one\n2. two');
});

test('a sentence in bold is not a heading', () => {
  const h = '<meta name="Generator" content="Cocoa HTML Writer"><style>p.p1 {font: 13.0px \'Helvetica Neue\'}</style>'
    + '<p class="p1">Plain body text that is long enough to count as body.</p><p class="p1"><b>This is important.</b></p>';
  assert.equal(convert(h), 'Plain body text that is long enough to count as body.\n**This is important.**');
});
