// Paste from Apple Mail, Notes and Pages: their HTML has one block per visual line, which Obsidian's own
// paste turns into one paragraph per line. This converts it line by line instead.
// Spec: _claude-knowledge "Obsidian and Apple apps format mapping". Pure: the DOM parser and the inline
// HTML→Markdown converter are passed in (Obsidian's htmlToMarkdown in the plugin, a stub in tests).

export interface PasteDeps {
  parse: (html: string) => Document;
  /** Converts inline HTML (links, bold, italic …) to Markdown. */
  inline: (html: string) => string;
}

const BULLET = /^\s*[•◦▪‣·⁃\-–]\s+/;
const BLOCK = /^(DIV|P|BLOCKQUOTE|UL|OL|H[1-6])$/;
const SHOW_TEXT = 4; // NodeFilter.SHOW_TEXT

/** Mail sends WebKit HTML; Notes and Pages send only RTF, which Chromium turns into "Cocoa HTML Writer" HTML. */
export const isCocoaHtml = (h: string) => /<meta name="Generator" content="Cocoa HTML Writer">/i.test(h);
export const isAppleHtml = (h: string) => isCocoaHtml(h) ||
  /Apple-interchange-newline|<div[^>]*>\s*<br\s*\/?>\s*<\/div>|class="?(Apple-|MailOutline)/i.test(h);

// ---- Headings: style names don't reach the clipboard, only the look (size, bold, italic, underline, grey) ----

interface Look { text: string; size: number; bold: boolean; italic: boolean; underline: boolean; grey: boolean }

function cssRules(doc: Document): Record<string, string> {
  const rules: Record<string, string> = {};
  const css = Array.from(doc.querySelectorAll('style')).map((s) => s.textContent ?? '').join('\n');
  for (const m of css.matchAll(/(\w+)\.(\w+)\s*\{([^}]*)\}/g)) rules[m[2]] = m[3];
  return rules;
}

function textNodes(el: Element): Node[] {
  const out: Node[] = [];
  const it = el.ownerDocument.createTreeWalker(el, SHOW_TEXT);
  for (let n = it.nextNode(); n; n = it.nextNode()) out.push(n);
  return out;
}

function look(p: Element, rules: Record<string, string>): Look | null {
  const text = (p.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  const css = rules[p.getAttribute('class') ?? ''] ?? '';
  const font = css.match(/font:\s*([^;]+)/)?.[1] ?? '';
  const size = parseFloat(font.match(/([\d.]+)px/)?.[1] ?? '0');
  const color = (css.match(/color:\s*(#[0-9a-f]{6})/i)?.[1] ?? '#000000').toLowerCase();
  const nodes = textNodes(p).filter((n) => (n.textContent ?? '').trim());
  // true if every text node of the line is inside an element matching `tags` or a class whose CSS matches `prop`
  const whole = (tags: RegExp, prop: RegExp) => nodes.every((n) => {
    for (let e = n.parentElement; e && e !== p.parentElement; e = e.parentElement) {
      if (tags.test(e.tagName)) return true;
      if (prop.test(rules[e.getAttribute('class') ?? ''] ?? '')) return true;
      if (e === p) break;
    }
    return false;
  });
  return {
    text, size, grey: color !== '#000000',
    bold: /\bbold\b/.test(font) || whole(/^(B|STRONG)$/, /font:[^;]*\bbold\b/),
    italic: /\bitalic\b/.test(font) || whole(/^(I|EM)$/, /font:[^;]*\bitalic\b/),
    underline: whole(/^U$/, /text-decoration:\s*underline/),
  };
}

/**
 * Heading level for a line's look, given the body size:
 * - Notes (body 13 px): Title 20+ → 1, Heading 16 bold → 2, Subheading 13 bold → 3 (a hand-bolded line looks the same).
 * - Pages template "Blank 2026-11-28" (body 11 px): Title 20 or Heading 12 bold → 1, Heading 2 10 italic+underline → 2,
 *   Heading 3 7 grey or Heading 3 Bold/Heading 4 (bold 11) → 3.
 * - Otherwise: lines bigger than the body ranked by size, then whole-line bold at body size.
 */
export function headingLevel(s: Look, body: number, biggerSizes: number[]): number {
  if (body === 13) return s.size >= 19 ? 1 : s.size >= 15 && s.bold ? 2 : s.size === 13 && s.bold ? 3 : 0;
  if (body === 11) {
    if (s.size >= 19 || (s.size === 12 && s.bold)) return 1;
    if (s.size === 10 && s.italic && s.underline) return 2;
    return (s.size <= 8 && s.grey) || (s.size === 11 && s.bold) ? 3 : 0;
  }
  if (s.size > body) return biggerSizes.indexOf(s.size) + 1;
  return s.size === body && s.bold ? biggerSizes.length + 1 : 0;
}

function markCocoaHeadings(doc: Document): void {
  const rules = cssRules(doc);
  const ps = Array.from(doc.body.querySelectorAll('p')).filter((p) => !p.closest('li'));
  const looks = new Map(ps.map((p) => [p, look(p, rules)] as const));
  const weight = new Map<number, number>();
  for (const s of looks.values()) if (s) weight.set(s.size, (weight.get(s.size) ?? 0) + s.text.length);
  const body = [...weight.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
  const bigger = [...new Set([...looks.values()].filter((s) => s && s.size > body).map((s) => s!.size))].sort((a, b) => b - a);
  for (const [p, s] of looks) {
    if (!s || s.text.length > 120 || /[.;,]$/.test(s.text)) continue;
    const n = Math.min(headingLevel(s, body, bigger), 6);
    if (!n) continue;
    const h = doc.createElement('h' + n);
    h.textContent = s.text;
    p.replaceWith(h);
  }
}

// ---- HTML → Markdown, one block per line ----

export function appleHtmlToMarkdown(html: string, deps: PasteDeps): string {
  const doc = deps.parse(html);
  if (isCocoaHtml(html)) markCocoaHeadings(doc);
  const out: string[] = [];
  const inline = (el: Element) => deps.inline(el.innerHTML).replace(/\n+/g, ' ').replace(/\\([[\]#>-])/g, '$1').trim();
  const isEmpty = (n: Element) => !(n.textContent ?? '').trim() && !n.querySelector('img');
  const span = () => doc.createElement('span');

  const emit = (line: string, prefix: string) => {
    if (!line.trim()) { out.push(prefix.trimEnd()); return; }
    const m = line.match(BULLET);
    out.push(prefix + (m ? '- ' + line.slice(m[0].length) : line));
  };

  const walk = (node: Element, prefix: string) => {
    let buf = span();
    const flush = () => {
      if (!buf.childNodes.length) return;
      const t = inline(buf);
      if (t) emit(t, prefix);
      buf = span();
    };
    for (const n of Array.from(node.childNodes)) {
      const el = n.nodeType === 1 ? (n as Element) : null;
      const tag = el?.tagName ?? '';
      if (tag === 'DIV' || tag === 'P') {
        flush();
        if (isEmpty(el!)) emit('', prefix);
        else if (Array.from(el!.children).some((c) => BLOCK.test(c.tagName))) walk(el!, prefix);
        else emit(inline(el!), prefix);
      } else if (tag === 'BLOCKQUOTE') { flush(); walk(el!, prefix + '> '); }
      else if (/^H[1-6]$/.test(tag)) { flush(); emit('#'.repeat(+tag[1]) + ' ' + inline(el!), prefix); }
      else if (tag === 'UL' || tag === 'OL') { flush(); walkList(el!, prefix, 0); }
      else if (tag === 'BR') flush();
      else if (tag === 'STYLE' || tag === 'TITLE' || tag === 'META' || tag === 'HEAD') continue;
      else buf.appendChild(n.cloneNode(true));
    }
    flush();
  };

  const walkList = (list: Element, prefix: string, depth: number) => {
    let i = 1;
    for (const li of Array.from(list.children)) {
      if (li.tagName !== 'LI') { if (/^(UL|OL)$/.test(li.tagName)) walkList(li, prefix, depth + 1); continue; }
      const subs = Array.from(li.children).filter((c) => /^(UL|OL)$/.test(c.tagName));
      const clone = li.cloneNode(true) as Element;
      Array.from(clone.children).filter((c) => /^(UL|OL)$/.test(c.tagName)).forEach((c) => c.remove());
      const marker = list.tagName === 'OL' ? `${i++}. ` : '- ';
      out.push(prefix + '\t'.repeat(depth) + marker + inline(clone).replace(BULLET, ''));
      for (const s of subs) walkList(s, prefix, depth + 1);
    }
  };

  walk(doc.body, '');

  // One blank line at most; none at the ends; a quoted blank line that ends a quote becomes a plain blank line.
  const isBlank = (l: string) => /^[>\s]*$/.test(l);
  const res: string[] = [];
  for (const l of out) if (!(isBlank(l) && (!res.length || isBlank(res[res.length - 1])))) res.push(l);
  for (let i = 0; i < res.length; i++) {
    if (/^>[>\s]*$/.test(res[i]) && !(res[i + 1] ?? '').startsWith(res[i].trimEnd())) res[i] = '';
  }
  while (res.length && isBlank(res[res.length - 1])) res.pop();
  return res.join('\n');
}
