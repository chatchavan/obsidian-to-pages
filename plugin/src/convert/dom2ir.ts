// Walks the HTML that Obsidian renders for a note (Reading view) and builds the IR.
// Runs inside Obsidian (needs the DOM, computed styles, canvas).
import { imageLabel } from '../bridge/local-media.ts';
import { hex, parseRgb, tint } from './ir.ts';
import type { Block, Callout, Doc, ImageData, ListInfo, Para, ParaStyle, Run, Table } from './ir.ts';

/** Opacity used for callout and list-callout backgrounds (Obsidian uses 0.1). */
const CALLOUT_ALPHA = 0.1;
const LIST_CALLOUT_ALPHA = 0.15;
const ICON_PX = 64; // raster size; shown at ICON_PT
const ICON_PT = 11;

type Marks = Omit<Run, 'text' | 'footnote' | 'image' | 'br'>;

/**
 * A list callout whose character is itself a list marker ("- + text"). Markdown parses it as an empty
 * item holding a one-item nested list, and the List Callouts plugin can't mark it up in offscreen
 * renders, so the walker recognises that shape when the note's source contains such a line.
 */
export interface MarkerCallout {
  char: string;
  rgb: [number, number, number];
  /** Lucide icon (from the plugin settings), or undefined to show the character. */
  svg?: Element;
}

/** li = [ul with exactly one li] [ul...]*, nothing else: the DOM of "- + text". */
function wrappedItem(li: Element): Element | null {
  const nodes = Array.from(li.childNodes).filter((n) => !(n.nodeType === Node.TEXT_NODE && !(n.textContent ?? '').trim()));
  const first = nodes[0];
  if (!(first instanceof HTMLElement) || first.tagName !== 'UL' || first.children.length !== 1) return null;
  if (nodes.slice(1).some((n) => !(n instanceof HTMLElement) || (n.tagName !== 'UL' && n.tagName !== 'OL'))) return null;
  const inner = first.children[0];
  return inner.tagName === 'LI' && !inner.classList.contains('lc-list-callout') && !inner.classList.contains('task-list-item') ? inner : null;
}

export class DomToIr {
  private listCounter = 0;
  private footnotes = new Map<string, Element>();
  private pending: Promise<void>[] = [];

  private root: HTMLElement;
  private markerCallout?: MarkerCallout;

  constructor(root: HTMLElement, markerCallout?: MarkerCallout) {
    this.root = root;
    this.markerCallout = markerCallout;
    for (const li of Array.from(root.querySelectorAll('section.footnotes li[id]'))) this.footnotes.set(li.id, li);
  }

  async convert(title: string): Promise<Doc> {
    const blocks = this.blocks(this.root, {});
    await Promise.all(this.pending);
    return { title, blocks };
  }

  // ---------- blocks ----------

  private blocks(container: Element, ctx: { list?: ListInfo; quote?: number }): Block[] {
    const out: Block[] = [];
    for (const el of Array.from(container.children)) out.push(...this.block(el as HTMLElement, ctx));
    return out;
  }

  private block(el: HTMLElement, ctx: { quote?: number }): Block[] {
    const tag = el.tagName.toLowerCase();
    const cls = el.classList;
    if (cls.contains('frontmatter') || cls.contains('frontmatter-container') || cls.contains('footnotes')
      || cls.contains('metadata-container') || cls.contains('copy-code-button') || tag === 'button'
      || cls.contains('embed-title') || cls.contains('markdown-embed-link') || cls.contains('mod-header')
      || cls.contains('mod-footer') || tag === 'style' || tag === 'script') return [];
    if (/^h[1-6]$/.test(tag)) {
      const n = Number(tag[1]);
      const style: ParaStyle = n <= 4 ? (`H${n}` as ParaStyle) : 'Body';
      return [{ kind: 'p', style, runs: this.inline(el, {}), bold: n > 4 || undefined }];
    }
    if (tag === 'p') return this.paragraph(el, ctx);
    if (tag === 'ul' || tag === 'ol') return this.list(el, 0, ctx);
    if (tag === 'hr') return [{ kind: 'hr' }];
    if (tag === 'table') return [this.table(el)];
    if (tag === 'pre') return this.codeBlock(el);
    if (tag === 'blockquote') return this.blocks(el, { quote: (ctx.quote ?? 0) + 1 });
    if (cls.contains('callout')) return [this.callout(el)];
    if (cls.contains('internal-embed') && cls.contains('image-embed')) {
      const img = el.querySelector('img');
      return img ? [{ kind: 'p', style: 'Body', runs: [this.image(img)] }] : [];
    }
    if (tag === 'img') return [{ kind: 'p', style: 'Body', runs: [this.image(el as HTMLImageElement)] }];
    // Generic containers: markdown-embed, dataview/tasks blocks, sections, divs.
    if (el.children.length) return this.blocks(el, ctx);
    const text = el.textContent?.trim();
    return text ? [{ kind: 'p', style: 'Body', runs: [{ text }] }] : [];
  }

  /** A <p> may contain block-level embeds; split around them. */
  private paragraph(el: HTMLElement, ctx: { quote?: number }): Block[] {
    const out: Block[] = [];
    let runs: Run[] = [];
    const flush = () => {
      trimRuns(runs);
      if (runs.some((r) => !isBlank(r))) out.push(this.para('Body', runs, ctx));
      runs = [];
    };
    for (const node of Array.from(el.childNodes)) {
      if (node instanceof HTMLElement && node.classList.contains('internal-embed') && node.classList.contains('markdown-embed')) {
        flush();
        out.push(...this.blocks(node, ctx));
      } else {
        runs.push(...this.inlineNode(node, {}));
      }
    }
    flush();
    return out;
  }

  private para(style: ParaStyle, runs: Run[], ctx: { quote?: number }, extra: Partial<Para> = {}): Para {
    const p: Para = { kind: 'p', style, runs, ...extra };
    if (ctx.quote) p.quote = ctx.quote;
    return p;
  }

  private list(el: HTMLElement, level: number, ctx: { quote?: number }): Block[] {
    const out: Block[] = [];
    const info: ListInfo = { ordered: el.tagName === 'OL', level, listId: ++this.listCounter };
    for (const outer of Array.from(el.children)) {
      if (outer.tagName !== 'LI') continue;
      let li: Element = outer;
      let runs: Run[] = [];
      let shade: string | undefined;
      // "- + text": use the inner item, plus the outer item's other nested lists as its children.
      let extra: ChildNode[] = [];
      const inner = this.markerCallout ? wrappedItem(outer) : null;
      if (inner && this.markerCallout) {
        const m = this.markerCallout;
        li = inner;
        extra = Array.from(outer.childNodes).filter((n) => n !== inner.parentElement);
        shade = tint(m.rgb, LIST_CALLOUT_ALPHA);
        if (m.svg) runs.push(this.icon(m.svg, m.rgb), { text: ' ' });
        else runs.push({ text: m.char, bold: true, color: hex(m.rgb) }, { text: ' ' });
      }
      const lc = li.classList.contains('lc-list-callout') ? (li as HTMLElement) : null;
      if (lc) {
        const rgb = parseRgb(lc.style.getPropertyValue('--lc-callout-color')) ?? [158, 158, 158];
        shade = tint(rgb, LIST_CALLOUT_ALPHA);
        const marker = lc.querySelector('.lc-list-marker');
        const svg = marker?.querySelector('svg');
        if (svg) runs.push(this.icon(svg, rgb), { text: ' ' });
        else if (marker) runs.push({ text: marker.textContent ?? '', bold: true, color: hex(rgb) }, { text: ' ' });
      }
      if (li.classList.contains('task-list-item')) {
        const c = li.getAttribute('data-task') || (li.classList.contains('is-checked') ? 'x' : ' ');
        runs.push({ text: c.trim() === '' ? '[  ] ' : /x/i.test(c) ? '[✓] ' : `[${c}] ` });
      }
      const nested: Block[] = [];
      const content = lc?.querySelector(':scope > .lc-li-wrapper') ?? li;
      const nodes = Array.from(content.childNodes).concat(lc ? Array.from(li.childNodes).filter((n) => n !== content) : [], extra);
      for (const node of nodes) {
        if (node instanceof HTMLElement) {
          const t = node.tagName;
          if (node.classList.contains('lc-list-marker') || t === 'INPUT' || node.classList.contains('list-bullet')
            || node.classList.contains('list-collapse-indicator') || t === 'BUTTON') continue;
          if (t === 'UL' || t === 'OL') { nested.push(...this.list(node, level + 1, ctx)); continue; }
          if (t === 'P') { runs.push(...this.inline(node, {})); continue; }
          if (node.classList.contains('callout') || t === 'TABLE' || t === 'PRE' || t === 'BLOCKQUOTE'
            || (node.classList.contains('internal-embed') && node.classList.contains('markdown-embed'))) {
            nested.push(...this.block(node, ctx));
            continue;
          }
        }
        runs.push(...this.inlineNode(node, {}));
      }
      // The text after a list-callout marker starts with the space that followed the marker in the source.
      if (shade) {
        const i = runs.findIndex((r, k) => k > 1 && r.text !== '');
        if (i > 0 && !runs[i].image) runs[i].text = runs[i].text.replace(/^\s+/, '');
      }
      trimRuns(runs);
      out.push(this.para('Body', runs, ctx, { list: info, shade }));
      out.push(...nested);
    }
    return out;
  }

  private table(el: HTMLElement): Table {
    const rows: Table['rows'] = [];
    const align: Table['align'] = [];
    for (const tr of Array.from(el.querySelectorAll(':scope > thead > tr, :scope > tbody > tr, :scope > tr'))) {
      const cells: Block[][] = [];
      let header = false;
      Array.from(tr.children).forEach((cell, i) => {
        header ||= cell.tagName === 'TH';
        const a = (cell as HTMLElement).style.textAlign || cell.getAttribute('align') || '';
        if (a === 'center' || a === 'right') align[i] = a; else align[i] ??= 'left';
        const inner = this.inline(cell as HTMLElement, {});
        trimRuns(inner);
        cells.push([{ kind: 'p', style: 'Body', runs: inner }]);
      });
      rows.push({ header, cells });
    }
    return { kind: 'table', rows, align };
  }

  private codeBlock(el: HTMLElement): Block[] {
    const code = el.querySelector('code') ?? el;
    const text = (code.textContent ?? '').replace(/\n$/, '');
    return text.split('\n').map((line) => ({ kind: 'p', style: 'Code', runs: [{ text: line }] }) as Para);
  }

  private callout(el: HTMLElement): Callout {
    const rgb = parseRgb(getComputedStyle(el).getPropertyValue('--callout-color')) ?? [8, 109, 221];
    const meta = (el.getAttribute('data-callout-metadata') ?? '').split('|').map((s) => s.trim().toLowerCase());
    const c: Callout = { kind: 'callout', color: hex(rgb), body: [] };
    const titleEl = el.querySelector(':scope > .callout-title');
    if (titleEl && !meta.includes('no-title')) {
      const title: Run[] = [];
      const svg = titleEl.querySelector('.callout-icon svg');
      if (svg && !meta.includes('no-icon')) title.push(this.icon(svg, rgb), { text: ' ' });
      const inner = titleEl.querySelector('.callout-title-inner');
      if (inner) title.push(...this.inline(inner as HTMLElement, { bold: true, color: hex(rgb) }));
      c.title = title;
    }
    const content = el.querySelector(':scope > .callout-content');
    if (content) c.body = this.blocks(content, {});
    return c;
  }

  // ---------- inline ----------

  private inline(el: HTMLElement, marks: Marks): Run[] {
    const out: Run[] = [];
    for (const n of Array.from(el.childNodes)) out.push(...this.inlineNode(n, marks));
    return out;
  }

  private inlineNode(node: Node, marks: Marks): Run[] {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent ?? '').replace(/\s*\n\s*/g, ' ');
      return text ? [{ text, ...marks }] : [];
    }
    if (!(node instanceof HTMLElement)) return [];
    const el = node;
    const tag = el.tagName.toLowerCase();
    const cls = el.classList;
    if (tag === 'br') return [{ text: '', br: true }];
    if (tag === 'input' || tag === 'button' || cls.contains('heading-collapse-indicator') || cls.contains('collapse-indicator')
      || cls.contains('footnote-backref') || cls.contains('copy-code-button') || cls.contains('tasks-backlink')
      || cls.contains('task-extras') || cls.contains('tasks-edit') || cls.contains('tasks-postpone')) return [];
    if (tag === 'img') return [this.image(el as HTMLImageElement)];
    if (tag === 'svg') return [];
    if (cls.contains('footnote-ref') || tag === 'sup' && el.querySelector('a.footnote-link')) {
      const a = el.querySelector('a');
      const id = (a?.getAttribute('href') ?? '').replace(/^#/, '');
      const li = this.footnotes.get(id);
      if (!li) return [];
      return [{ text: '', footnote: this.blocks(li, {}) }];
    }
    if (cls.contains('internal-embed') && cls.contains('image-embed')) {
      const img = el.querySelector('img');
      return img ? [this.image(img)] : [];
    }
    const m: Marks = { ...marks };
    if (tag === 'strong' || tag === 'b') m.bold = true;
    if (tag === 'em' || tag === 'i') m.italic = true;
    if (tag === 'del' || tag === 's') m.strike = true;
    if (tag === 'u') m.underline = true;
    if (tag === 'code') m.code = true;
    if (tag === 'mark') m.highlight = 'FFF3A3';
    if (tag === 'a') {
      if (cls.contains('external-link') || /^(https?|mailto):/.test(el.getAttribute('href') ?? '')) m.link = el.getAttribute('href') ?? undefined;
      else if (cls.contains('internal-link')) m.fakeLink = true;
    }
    if ([...cls].some((c) => c.startsWith('ftc-'))) {
      const rgb = parseRgb(getComputedStyle(el).color);
      if (rgb) m.color = hex(rgb);
    }
    return this.inline(el, m);
  }

  // ---------- assets ----------

  private image(img: HTMLImageElement): Run {
    const run: Run = { text: '', isImage: true };
    this.pending.push((async () => {
      try {
        const res = await fetch(img.currentSrc || img.src);
        const blob = await res.blob();
        const bmp = await createImageBitmap(blob);
        const wAttr = Number(img.getAttribute('width')) || 0;
        const maxW = 450; // points, roughly the text width of an A4 page
        let w = wAttr || bmp.width * 0.75;
        let h = wAttr ? (bmp.height * wAttr) / bmp.width : bmp.height * 0.75;
        if (w > maxW) { h = (h * maxW) / w; w = maxW; }
        const type = /png/.test(blob.type) ? 'png' : /gif/.test(blob.type) ? 'gif' : 'jpg';
        let data: Uint8Array = new Uint8Array(await blob.arrayBuffer());
        let t: ImageData['type'] = type;
        if (!/png|jpe?g|gif/.test(blob.type)) { data = await rasterise(bmp, bmp.width, bmp.height); t = 'png'; }
        run.image = { data, type: t, width: w, height: h };
      } catch (e) {
        run.text = `[image: ${imageLabel(img)}]`;
        console.warn('obsidian-to-pages: image failed', img.src, e);
      }
    })());
    return run;
  }

  /** Lucide icon SVG → coloured PNG. */
  private icon(svg: Element, rgb: [number, number, number]): Run {
    const run: Run = { text: '', isImage: true };
    this.pending.push((async () => {
      const clone = svg.cloneNode(true) as SVGElement;
      clone.setAttribute('width', String(ICON_PX));
      clone.setAttribute('height', String(ICON_PX));
      clone.setAttribute('stroke', `rgb(${rgb.join(',')})`);
      clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      clone.removeAttribute('class');
      const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(clone.outerHTML.replace(/currentColor/g, `rgb(${rgb.join(',')})`));
      const img = new Image();
      img.src = url;
      await img.decode();
      const data = await rasterise(img, ICON_PX, ICON_PX);
      run.image = { data, type: 'png', width: ICON_PT, height: ICON_PT };
    })());
    return run;
  }
}

async function rasterise(src: CanvasImageSource, w: number, h: number): Promise<Uint8Array> {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d')!.drawImage(src, 0, 0, w, h);
  const blob: Blob = await new Promise((r) => canvas.toBlob((b) => r(b!), 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

/** Line breaks and white space. Not images: their picture may still be loading, so check `isImage`, not `image`. */
function isBlank(r: Run): boolean {
  return !r.isImage && !r.footnote && !r.text.trim();
}

function trimRuns(runs: Run[]) {
  for (let i = 1; i < runs.length; i++) {
    if (runs[i - 1].br && runs[i].text && !runs[i].image) runs[i].text = runs[i].text.replace(/^\s+/, '');
  }
  while (runs.length && isBlank(runs[0])) runs.shift();
  while (runs.length && isBlank(runs[runs.length - 1])) runs.pop();
  if (runs.length && runs[0].text && !runs[0].image) runs[0].text = runs[0].text.replace(/^\s+/, '');
  const last = runs[runs.length - 1];
  if (last && last.text && !last.image) last.text = last.text.replace(/\s+$/, '');
}
