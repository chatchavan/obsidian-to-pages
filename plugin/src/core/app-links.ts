// Links that only work on the user's own Mac (Hookmark, Obsidian, Mail, Keyboard Maestro, files). They can also
// reveal folder names: the "p" part of a hook:// link is base64 of the parent folders. Pure: no Obsidian or Node
// imports. Counts them and removes them, keeping the link text, in rendered HTML and in Markdown.
// Left alone: code (literal on purpose) and images (not links).

const SCHEME = '(?:hook|obsidian|message|kmtrigger|file):';
const APP_HREF = new RegExp(`^\\s*${SCHEME}`, 'i');
/** A URL written out in text. Brackets only in pairs, so a surrounding "(…)" stays. */
const BARE = `(?<![\\w.+-])${SCHEME}//(?:\\([^\\s()]*\\)|\\[[^\\s\\[\\]]*\\]|'(?=\\w)|[^\\s<>"'\`()\\[\\]|])+(?<![.,;:!?])`;
/** Web addresses are matched first, so an app URL inside one is not touched. */
const WEB = 'https?://[^\\s<>"\')\\]]+';

export function isAppLink(href: string | null | undefined): boolean {
  return !!href && APP_HREF.test(href);
}

/** True if the text has no letter or digit, e.g. "📄": as plain text it would tell the reader nothing. */
function isIconOnly(text: string): boolean {
  return !/[\p{L}\p{N}]/u.test(text.replace(/[0-9#*]\uFE0F?\u20E3/g, ''));
}

const withoutUrls = (s: string) => s.replace(new RegExp(BARE, 'gi'), '');

// ---------- rendered HTML ----------

const NOT_CONTENT = 'pre, code, svg, style, script, .frontmatter, .frontmatter-container, .metadata-container, .mod-header, .mod-footer';
/** Elements that go when removing a link leaves them empty. Others (table cells, callouts, divs) stay. */
const REMOVE_IF_EMPTY = /^(A|SPAN|STRONG|B|EM|I|DEL|S|U|MARK|SUB|SUP|FONT|P|LI|UL|OL|BLOCKQUOTE|H[1-6])$/;
const DECORATION = 'input, button, .list-bullet, .collapse-indicator, .heading-collapse-indicator, .list-collapse-indicator, .lc-list-marker';

function appAnchors(root: Element): Element[] {
  return Array.from(root.querySelectorAll('a[href]')).filter((a) => isAppLink(a.getAttribute('href')) && !a.closest(NOT_CONTENT));
}

/** Text nodes outside code and hidden parts that contain a written-out app URL. */
function textWithUrls(root: Element): Text[] {
  root.normalize(); // a URL may be split over neighbouring text nodes
  const out: Text[] = [];
  const walk = (n: Node) => {
    if (n.nodeType === 3) { if (bareUrls(n.textContent ?? '').length) out.push(n as Text); }
    else if (n.nodeType === 1 && !(n as Element).matches(NOT_CONTENT)) Array.from(n.childNodes).forEach(walk);
  };
  Array.from(root.childNodes).forEach(walk);
  return out;
}

function bareUrls(text: string): { start: number; end: number }[] {
  return [...text.matchAll(new RegExp(`${WEB}|${BARE}`, 'gi'))].filter((m) => isAppLink(m[0]))
    .map((m) => ({ start: m.index!, end: m.index! + m[0].length }));
}

export function countAppLinks(root: Element): number {
  const anchors = appAnchors(root);
  const inText = textWithUrls(root).filter((t) => !anchors.some((a) => a.contains(t)));
  return anchors.length + inText.reduce((n, t) => n + bareUrls(t.textContent ?? '').length, 0);
}

/** Replaces app links by their text, in place. Icon-only links and written-out app URLs are removed. */
export function unlinkAppLinks(root: Element): void {
  for (const a of appAnchors(root)) {
    if (!a.querySelector('img, svg') && isIconOnly(withoutUrls(a.textContent ?? ''))) removeWithLine(a, root);
    else a.replaceWith(...Array.from(a.childNodes));
  }
  for (const t of textWithUrls(root)) {
    const text = t.textContent ?? '';
    const doc = root.ownerDocument;
    const nodes: Node[] = [];
    const marks: Element[] = [];
    let at = 0;
    for (const u of bareUrls(text)) {
      const mark = doc.createElement('span');
      marks.push(mark);
      nodes.push(doc.createTextNode(text.slice(at, u.start)), mark);
      at = u.end;
    }
    nodes.push(doc.createTextNode(text.slice(at)));
    t.replaceWith(...nodes);
    marks.forEach((m) => removeWithLine(m, root));
  }
}

function isEmpty(el: Element): boolean {
  const c = el.cloneNode(true) as Element;
  c.querySelectorAll(DECORATION).forEach((e) => e.remove());
  return !(c.textContent ?? '').trim() && !c.querySelector('img, svg, video, audio, iframe, canvas, table, hr');
}

/** Removes `node`, the elements it leaves empty, and the line break or space that belonged to it. */
export function removeWithLine(node: Element, root: Element): void {
  let n = node;
  for (;;) {
    const parent = n.parentElement;
    n.replaceWith(root.ownerDocument.createTextNode(''));
    if (!parent) return;
    if (parent === root || !REMOVE_IF_EMPTY.test(parent.tagName) || !isEmpty(parent)) { tidy(parent); return; }
    n = parent;
  }
}

const isBr = (n: Node | undefined) => n?.nodeName === 'BR';

/** Drops line breaks around an emptied line, and doubled spaces, among the direct children of `el`. */
function tidy(el: Element): void {
  // Empty text nodes mark where something was removed.
  const nodes = Array.from(el.childNodes);
  nodes.forEach((n, i) => {
    if (n.nodeType !== 3 || n.textContent !== '') return;
    const blank = (x: Node | undefined) => x?.nodeType === 3 && !(x.textContent ?? '').trim();
    let p = i - 1, q = i + 1;
    while (blank(nodes[p])) p--;
    while (blank(nodes[q])) q++;
    const before = nodes[i - 1], after = nodes[i + 1];
    if ((!nodes[p] || isBr(nodes[p])) && isBr(nodes[q])) nodes[q].parentNode?.removeChild(nodes[q]);
    else if (isBr(nodes[p]) && !nodes[q]) nodes[p].parentNode?.removeChild(nodes[p]);
    else if (before?.nodeType === 3 && /\s$/.test(before.textContent ?? '')
      && (!after || isBr(after) || (after.nodeType === 3 && /^[\s.,;:!?)\]]/.test(after.textContent ?? '')))) {
      before.textContent = (before.textContent ?? '').trimEnd();
    } else if (!nodes[p] && after?.nodeType === 3) after.textContent = (after.textContent ?? '').trimStart();
    n.parentNode?.removeChild(n);
  });
}

// ---------- Markdown ----------

const GONE = '\uE000'; // private-use character: marks a removed link until its line is tidied
const TEXT = '((?:\\\\.|\\[[^\\[\\]\\n]*\\]|\\n(?![ \\t]*\\n)|[^\\[\\]\\\\\\n])*)';
/** Fenced and inline code (two groups). Needs the flags g and m. */
export const CODE = '^[ \\t>]*(```+|~~~+)[^\\n]*\\n[\\s\\S]*?^[ \\t>]*\\1[^\\n]*$|(?<!`)(`+)(?!`)[^\\n]*?(?<!`)\\2(?!`)';
/** `refs`: labels of the reference definitions that point to an app link. */
const mdPattern = (refs: string[]) => new RegExp([
  CODE, // groups 1, 2
  `\\[${TEXT}\\]\\(\\s*(?:<${SCHEME}[^>\\n]*>|${SCHEME}(?:\\\\.|\\([^()\\s]*\\)|[^()\\s\\\\])*)(?:\\s+(?:"[^"\\n]*"|'[^'\\n]*'))?\\s*\\)`, // 3
  '!\\[[^\\]\\n]*\\]\\((?:<[^>\\n]*>|[^)\\n]*)\\)', // image: kept
  `<a\\s[^>]*href\\s*=\\s*["']?${SCHEME}[^>]*>([\\s\\S]*?)</a>`, // 4
  `<${SCHEME}[^>\\s]*>`,
  `^ {0,3}\\[(?!\\^)[^\\]\\n]+\\]:[ \\t]*<?${SCHEME}[^\\n]*$`, // reference definition
  // 5 (+6), 7: reference links [text][ref], [ref][], [ref]
  ...(refs.length ? [`(?<!!)\\[${TEXT}\\]\\[(${refs.join('|')})\\]`, `(?<!!)\\[(${refs.join('|')})\\](?:\\[\\])?(?![\\[(:])`] : []),
  WEB,
  BARE,
].join('|'), 'gim');

function replaceInMarkdown(md: string): { text: string; count: number } {
  const refs = [...md.matchAll(new RegExp(`^ {0,3}\\[(?!\\^)([^\\]\\n]+)\\]:[ \\t]*<?${SCHEME}`, 'gim'))]
    .map((m) => m[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  let count = 0;
  const label = (s: string) => {
    const t = withoutUrls(s);
    return !t.includes('![') && isIconOnly(t) ? GONE : t;
  };
  const text = md.replace(mdPattern(refs), (all: string, ...g: (string | undefined)[]) => {
    const [fence, tick, linkText, htmlText] = g;
    // Groups 5 and 7 exist only with refs; without them these are the match offset and the input.
    const shown = linkText ?? htmlText ?? (refs.length ? g[4] ?? g[6] : undefined);
    if (fence || tick || (shown === undefined && /^(!\[|https?:)/i.test(all))) return all;
    if (shown === undefined && /^ {0,3}\[/.test(all)) return GONE; // definition: counted where it is used
    count++;
    return label(shown ?? '');
  });
  return { text, count };
}

export function countAppLinksMd(md: string): number {
  return replaceInMarkdown(md).count;
}

/** The Markdown counterpart of `unlinkAppLinks`. Also cleans properties and %% comments %%. */
export function unlinkAppLinksMd(md: string): string {
  const { text } = replaceInMarkdown(md);
  if (!text.includes(GONE)) return text;
  const lines = text.split('\n');
  const indent = (s: string | undefined) => (s?.trim() ? s.match(/^[\s>]*/)![0].length : -1);
  return lines.flatMap((line, i) => {
    if (!line.includes(GONE)) return [line];
    const t = line
      .replace(/\uE000(?:[ \t]*\uE000)*/g, GONE)
      .replace(/(\*\*|__|~~|==|\*|_)\uE000\1/g, GONE)
      .replace(/^([\s>]*(?:(?:[-*+]|\d+[.)])[ \t]+(?:\[.\][ \t]+)?|#{1,6}[ \t]+)?)\uE000[ \t]*/, '$1')
      .replace(/[ \t]+\uE000(?=[\s.,;:!?)\]]|$)/g, '')
      .replace(/\uE000/g, '');
    const empty = /^[\s>]*(?:(?:[-*+]|\d+[.)])(?:[ \t]+\[.\])?|#{1,6})?\s*$/.test(t);
    // A list item with indented content below it stays, so that content keeps its place.
    const hasChildren = /^[\s>]*(?:[-*+]|\d+[.)])/.test(t) && indent(lines[i + 1]) > indent(line);
    return empty && !hasChildren ? [] : [t];
  }).join('\n');
}
