// Copy for Mail and Notes (and a Pages fallback): HTML in Mail's own shape + RTF sized to the Pages template
// + the Markdown source as text. Spec: _claude-knowledge "Obsidian and Apple apps format mapping".
// Mail reads the HTML; Notes and Pages read the RTF (verified 2026-11-29, "variant 5").
import { execFile } from 'child_process';
import { withoutPictures } from './web-archive.ts';
import { dropLocalMedia, type LeftOut } from './local-media.ts';

/** `webarchive`: only if there are pictures; the HTML then has placeholders for them. */
export interface RichClip { text: string; html: string; rtf: string; webarchive?: Uint8Array; leftOut: LeftOut }

const JUNK = '.list-bullet, .collapse-indicator, .heading-collapse-indicator, .list-collapse-indicator, .copy-code-button, '
  + '.frontmatter, .frontmatter-container, .mod-header, .mod-footer, .edit-block-button, .markdown-embed-link';

function clean(root: Element): LeftOut {
  root.querySelectorAll(JUNK).forEach((e) => e.remove());
  const leftOut = dropLocalMedia(root);
  // Internal links can't work outside Obsidian: keep the text.
  root.querySelectorAll('a.internal-link').forEach((a) => a.replaceWith(root.ownerDocument.createTextNode(a.textContent ?? '')));
  root.querySelectorAll('*').forEach((e) => {
    const picture = e.tagName === 'IMG' && /^data:/i.test(e.getAttribute('src') ?? '');
    for (const a of Array.from(e.attributes)) {
      const keep = (e.tagName === 'A' && a.name === 'href') || (e.tagName === 'IMG' && (a.name === 'src' || (a.name === 'width' && /^\d+$/.test(a.value))
        || (a.name === 'alt' && picture)))
        || (e.tagName === 'INPUT' && (a.name === 'type' || a.name === 'checked'));
      if (!keep) e.removeAttribute(a.name);
    }
  });
  return leftOut;
}

/**
 * Rendered Markdown (Obsidian's reading-view DOM) → HTML shaped like Mail's own: one <div> per line,
 * <div><br></div> between paragraphs, <h1>–<h4>, real lists. Pure: changes `rendered` in place.
 * Images with a local path are dropped and counted; `inlineImages` turns them into data: URIs before this.
 */
export function toAppleHtml(rendered: Element): { html: string; leftOut: LeftOut } {
  const leftOut = clean(rendered);
  const parts: string[] = [];
  let prev = '';
  // Obsidian wraps each rendered section in a <div>.
  const blocks = Array.from(rendered.children).flatMap((c) => (c.tagName === 'DIV' ? Array.from(c.children) : [c]));
  for (const b of blocks) {
    const t = b.tagName;
    if (t === 'P') {
      if (prev === 'P') parts.push('<div><br></div>');
      for (const seg of b.innerHTML.split(/<br\s*\/?>\n?/)) parts.push(`<div>${seg.trim() || '<br>'}</div>`);
    } else if (/^H[1-4]$/.test(t)) parts.push(`<${t.toLowerCase()}>${b.innerHTML.trim()}</${t.toLowerCase()}>`);
    else if (/^H[56]$/.test(t)) parts.push(`<div><b>${b.innerHTML.trim()}</b></div>`);
    else if (/^(UL|OL|BLOCKQUOTE|TABLE|PRE|HR)$/.test(t)) parts.push(b.outerHTML);
    else if ((b.textContent ?? '').trim()) parts.push(`<div>${b.innerHTML}</div>`);
    prev = t;
  }
  return { html: parts.join(''), leftOut };
}

/**
 * CSS that sizes the RTF like the Pages template "Blank 2026-11-28" (textutil maps px to pt 1:1):
 * Body HN 11, Heading HN Bold 12, Heading 2 HN italic+underline 10, H3/H4 bold 11 (like the docx writer).
 */
export const RTF_CSS = "body{font:11px 'Helvetica Neue'} div,p,li,ul,ol{margin:0} h1,h2,h3,h4{margin:0;font-family:'Helvetica Neue'} "
  + 'h1{font-size:12px;font-weight:bold} h2{font-size:10px;font-weight:normal;font-style:italic;text-decoration:underline} '
  + 'h3,h4{font-size:11px;font-weight:bold}';

/** HTML → RTF with macOS textutil (Cocoa's list encoding is the only one Pages reads correctly). It drops images, so pictures aren't sent to it. */
export function htmlToRtf(html: string): Promise<string> {
  const doc = `<html><head><meta charset="utf-8"><style>${RTF_CSS}</style></head><body>${withoutPictures(html)}</body></html>`;
  return new Promise((resolve, reject) => {
    const p = execFile('/usr/bin/textutil', ['-stdin', '-stdout', '-format', 'html', '-convert', 'rtf', '-inputencoding', 'UTF-8'],
      { timeout: 15000, maxBuffer: 64 * 1024 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
    p.stdin?.end(doc);
  });
}

/** Removes a leading YAML front matter block. */
export function stripFrontMatter(md: string): string {
  return md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
}
