// IR → .docx (WordprocessingML written directly, zipped with fflate). Pure; runs in Node and Obsidian.
import { zipSync, strToU8 } from 'fflate';
import { tint } from '../convert/ir.ts';
import type { Block, Callout, Doc, ImageData, Para, Run, Table } from '../convert/ir.ts';
import type { StyleMap, TemplateStyles } from './styles.ts';
import {
  BODY_ID, CODE_ID, DEFAULT_MAP, LINK_ID, TEMPLATE, esc, listNumIds, numberingXml, paraStyleId, stylesXml,
} from './styles.ts';

export interface WriteOptions {
  template?: TemplateStyles;
  map?: StyleMap;
}

/** A4 with 2 cm margins, as in the template. */
const PAGE = { w: 11906, h: 16838, margin: 1134 };
const TEXT_W = PAGE.w - 2 * PAGE.margin; // twips
const CALLOUT_PAD = 140; // twips, left/right cell margin
const TABLE_BORDER = 'BFBFBF';
const CODE_FILL = 'F2F2F2';
const HIGHLIGHT = 'FFF3A3';
const QUOTE_BAR = 'BFBFBF';
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
  + 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
  + 'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" '
  + 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
  + 'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

class Writer {
  private rels: string[] = [];
  private media: Record<string, Uint8Array> = {};
  private links = new Map<string, string>();
  private footnotes: string[] = [];
  private imgCount = 0;
  private restarts: { numId: number; style: string }[] = [];
  private nextRestart = 1001;
  /** IR listId → numId for numbered lists. */
  private olNum = new Map<number, number>();
  private currentOl: number | null = null;
  private numIds: ReturnType<typeof listNumIds>;
  /** > 0 while writing inside a callout cell: Pages can't nest tables. */
  private inCell = 0;

  private t: TemplateStyles;
  private map: StyleMap;

  constructor(t: TemplateStyles, map: StyleMap) {
    this.t = t;
    this.map = map;
    this.numIds = listNumIds(t);
  }

  build(doc: Doc): Uint8Array {
    // An empty title (clipboard copies of a selection) writes no Title paragraph.
    let body = doc.title ? this.para({ kind: 'p', style: 'Title', runs: [{ text: doc.title }] }, TEXT_W) : '';
    body += this.blocks(doc.blocks, TEXT_W);
    body += `<w:sectPr><w:footnotePr><w:numFmt w:val="decimal"/></w:footnotePr><w:pgSz w:w="${PAGE.w}" w:h="${PAGE.h}" w:orient="portrait"/>`
      + `<w:pgMar w:top="${PAGE.margin}" w:right="${PAGE.margin}" w:bottom="${PAGE.margin}" w:left="${PAGE.margin}" w:header="709" w:footer="850" w:gutter="0"/></w:sectPr>`;
    const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>${body}</w:body></w:document>`;

    const rels = [
      `<Relationship Id="rIdStyles" Type="${REL}/styles" Target="styles.xml"/>`,
      `<Relationship Id="rIdNumbering" Type="${REL}/numbering" Target="numbering.xml"/>`,
      `<Relationship Id="rIdSettings" Type="${REL}/settings" Target="settings.xml"/>`,
      `<Relationship Id="rIdFootnotes" Type="${REL}/footnotes" Target="footnotes.xml"/>`,
      ...this.rels,
    ];
    const files: Record<string, Uint8Array> = {
      '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        + '<Default Extension="xml" ContentType="application/xml"/>'
        + '<Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/>'
        + '<Default Extension="jpg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/>'
        + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
        + '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
        + '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>'
        + '<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>'
        + '<Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/>'
        + '</Types>'),
      '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + `<Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`),
      'word/document.xml': strToU8(document),
      'word/_rels/document.xml.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`),
      'word/styles.xml': strToU8(stylesXml(this.t, this.map)),
      'word/numbering.xml': strToU8(numberingXml(this.t, this.restarts)),
      'word/settings.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">`
        + '<w:defaultTabStop w:val="720"/><w:footnotePr><w:footnote w:id="-1"/><w:footnote w:id="0"/></w:footnotePr></w:settings>'),
      'word/footnotes.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:footnotes ${NS}>`
        + '<w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote>'
        + '<w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>'
        + this.footnotes.join('') + '</w:footnotes>'),
    };
    for (const [name, data] of Object.entries(this.media)) files['word/media/' + name] = data;
    return zipSync(files, { level: 6 });
  }

  // ---------- blocks ----------

  private blocks(blocks: Block[], width: number): string {
    let x = '';
    blocks.forEach((b, i) => {
      if (b.kind !== 'p' || !b.list) this.currentOl = null;
      x += this.block(b, width);
      const next = blocks[i + 1];
      // A table (callout) needs a paragraph after it; also gives space before the next block.
      if ((b.kind === 'table' || b.kind === 'callout') && !this.inCell) x += this.spacer();
      // Obsidian shows a gap between consecutive paragraphs; the reference document uses an empty line.
      else if (isPlain(b) && next && isPlain(next)) x += this.spacer();
    });
    return x;
  }

  private block(b: Block, width: number): string {
    switch (b.kind) {
      case 'p': return this.para(b, width);
      case 'hr': return `<w:p><w:pPr><w:pStyle w:val="${BODY_ID}"/><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="${TABLE_BORDER}"/></w:pBdr></w:pPr></w:p>`;
      case 'table': return this.inCell ? this.flatTable(b, width) : this.table(b, width);
      case 'callout': return this.inCell ? this.flatCallout(b, width) : this.callout(b, width);
    }
  }

  private spacer(): string {
    return `<w:p><w:pPr><w:pStyle w:val="${BODY_ID}"/></w:pPr></w:p>`;
  }

  private styleFor(p: Para): string {
    switch (p.style) {
      case 'Title': return paraStyleId(this.map.title);
      case 'H1': return paraStyleId(this.map.h1);
      case 'H2': return paraStyleId(this.map.h2);
      case 'H3': return paraStyleId(this.map.h3);
      case 'H4': return paraStyleId(this.map.h4);
      default: return p.quote ? paraStyleId(this.map.quote) : BODY_ID;
    }
  }

  private numIdFor(p: Para): number | null {
    if (!p.list) return null;
    if (!p.list.ordered) return this.numIds[this.map.bulletList]?.use ?? null;
    const base = this.numIds[this.map.numberList];
    if (!base) return null;
    // Each top-level numbered list restarts at 1; nested numbered lists share their parent's numbering
    // (their level restarts automatically after each parent item).
    let num = this.olNum.get(p.list.listId);
    if (num === undefined) {
      if (p.list.level === 0 || this.currentOl === null) {
        num = this.olNum.size === 0 ? base.use : this.nextRestart++;
        if (num !== base.use) this.restarts.push({ numId: num, style: this.map.numberList });
        this.currentOl = num;
      } else {
        num = this.currentOl;
      }
      this.olNum.set(p.list.listId, num);
    }
    return num;
  }

  private para(p: Para, width: number, deco: { bar?: string; fill?: string } = {}): string {
    let ppr = `<w:pStyle w:val="${esc(this.styleFor(p))}"/>`;
    const numId = this.numIdFor(p);
    if (numId !== null) ppr += `<w:numPr><w:ilvl w:val="${Math.min(p.list!.level, 8)}"/><w:numId w:val="${numId}"/></w:numPr>`;
    const bar = deco.bar ?? (p.quote ? QUOTE_BAR : undefined);
    if (bar) ppr += `<w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="${bar}"/></w:pBdr>`;
    const fill = p.style === 'Code' ? CODE_FILL : p.shade ?? deco.fill;
    if (fill) ppr += `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>`;
    if (p.style === 'Code') ppr += '<w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/>';
    if (p.quote) ppr += `<w:ind w:left="${240 * p.quote}"/>`;
    if (p.align) ppr += `<w:jc w:val="${p.align}"/>`;
    const runs = p.runs.map((r) => this.run(r, { bold: p.bold, code: p.style === 'Code' }, width)).join('');
    return `<w:p><w:pPr>${ppr}</w:pPr>${runs}</w:p>`;
  }

  private run(r: Run, base: { bold?: boolean; code?: boolean }, width: number): string {
    if (r.footnote) return this.footnoteRef(r.footnote);
    if (r.image) return this.image(r.image, width);
    if (r.br) return '<w:r><w:br/></w:r>';
    if (!r.text) return '';
    let rpr = '';
    const code = r.code || base.code;
    if (code) rpr += `<w:rStyle w:val="${CODE_ID}"/>`;
    else if (r.link || r.fakeLink) rpr += `<w:rStyle w:val="${LINK_ID}"/>`;
    if (r.bold || base.bold) rpr += '<w:b w:val="1"/>';
    if (r.italic) rpr += '<w:i w:val="1"/>';
    if (r.strike) rpr += '<w:strike w:val="1"/>';
    if (r.color) rpr += `<w:color w:val="${r.color}"/>`;
    else if (base.code) rpr += '<w:color w:val="333333"/>';
    if (r.underline) rpr += '<w:u w:val="single"/>';
    if (r.highlight) rpr += `<w:shd w:val="clear" w:color="auto" w:fill="${r.highlight === 'yellow' ? HIGHLIGHT : r.highlight}"/>`;
    const text = esc(r.text).split('\t').map((s) => `<w:t xml:space="preserve">${s}</w:t>`).join('<w:tab/>');
    const xml = `<w:r>${rpr ? `<w:rPr>${rpr}</w:rPr>` : ''}${text}</w:r>`;
    if (r.link) return `<w:hyperlink r:id="${this.linkRel(r.link)}">${xml}</w:hyperlink>`;
    return xml;
  }

  private linkRel(url: string): string {
    let id = this.links.get(url);
    if (!id) {
      id = `rIdLink${this.links.size + 1}`;
      this.links.set(url, id);
      this.rels.push(`<Relationship Id="${id}" Type="${REL}/hyperlink" Target="${esc(url)}" TargetMode="External"/>`);
    }
    return id;
  }

  private footnoteRef(body: Block[]): string {
    const id = this.footnotes.length + 1;
    // Footnote content: first paragraph gets the footnote mark; nested blocks are flattened to paragraphs.
    const paras = body.length ? body : [{ kind: 'p', style: 'Body', runs: [] } as Para];
    let x = '';
    paras.forEach((b, i) => {
      if (b.kind !== 'p') { x += this.block(b, TEXT_W); return; }
      const mark = i === 0 ? '<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> </w:t></w:r>' : '';
      x += `<w:p><w:pPr><w:pStyle w:val="${esc(paraStyleId(this.map.footnote))}"/></w:pPr>${mark}${b.runs.map((r) => this.run(r, {}, TEXT_W)).join('')}</w:p>`;
    });
    this.footnotes.push(`<w:footnote w:id="${id}">${x}</w:footnote>`);
    return `<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteReference w:id="${id}"/></w:r>`;
  }

  private image(img: ImageData, width: number): string {
    const n = ++this.imgCount;
    const name = `image${n}.${img.type === 'jpg' ? 'jpeg' : img.type}`;
    this.media[name] = img.data;
    const rid = `rIdImg${n}`;
    this.rels.push(`<Relationship Id="${rid}" Type="${REL}/image" Target="media/${name}"/>`);
    let w = img.width, h = img.height;
    const maxPt = width / 20;
    if (w > maxPt) { h = (h * maxPt) / w; w = maxPt; }
    const cx = Math.round(w * 12700), cy = Math.round(h * 12700);
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/>`
      + `<wp:docPr id="${n}" name="${name}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>`
      + '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
      + `<pic:pic><pic:nvPicPr><pic:cNvPr id="${n}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr>`
      + `<pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
      + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>`
      + '</a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
  }

  // ---------- tables ----------

  private cell(blocks: Block[], width: number, extra = '', head?: Para): string {
    const saved = this.currentOl;
    this.currentOl = null;
    this.inCell++;
    let inner = (head ? this.para(head, width - 2 * CALLOUT_PAD) : '') + this.blocks(blocks, width - 2 * CALLOUT_PAD);
    this.inCell--;
    this.currentOl = saved;
    if (!inner.endsWith('</w:p>')) inner += this.spacer(); // a cell must end with a paragraph
    return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${extra}</w:tcPr>${inner}</w:tc>`;
  }

  private table(t: Table, width: number): string {
    const cols = Math.max(...t.rows.map((r) => r.cells.length));
    const colW = Math.floor(width / cols);
    const border = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
      .map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="${TABLE_BORDER}"/>`).join('');
    let x = `<w:tbl><w:tblPr><w:tblW w:w="${colW * cols}" w:type="dxa"/><w:tblBorders>${border}</w:tblBorders>`
      + '<w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr>'
      + `<w:tblGrid>${`<w:gridCol w:w="${colW}"/>`.repeat(cols)}</w:tblGrid>`;
    for (const row of t.rows) {
      x += `<w:tr>${row.header ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}`;
      for (let c = 0; c < cols; c++) {
        const blocks = (row.cells[c] ?? []).map((b) => {
          if (b.kind !== 'p') return b;
          const runs = row.header ? b.runs.map((r) => ({ ...r, bold: true })) : b.runs;
          const a = t.align[c];
          const align = a === 'center' || a === 'right' ? a : undefined;
          return { ...b, runs, align };
        });
        x += this.cell(blocks, colW);
      }
      x += '</w:tr>';
    }
    return x + '</w:tbl>';
  }

  /** Table inside a table cell: one paragraph per row, cells separated by tabs. */
  private flatTable(t: Table, width: number): string {
    return t.rows.map((row) => {
      const runs: Run[] = [];
      row.cells.forEach((cell, c) => {
        if (c) runs.push({ text: '\t' });
        for (const b of cell) if (b.kind === 'p') runs.push(...b.runs.map((r) => (row.header ? { ...r, bold: true } : r)));
      });
      return this.para({ kind: 'p', style: 'Body', runs }, width);
    }).join('');
  }

  /** Callout inside a callout: title and body paragraphs with the callout's tint and a coloured left bar. */
  private flatCallout(c: Callout, width: number): string {
    const rgb = [0, 2, 4].map((i) => parseInt(c.color.slice(i, i + 2), 16)) as [number, number, number];
    const fill = tint(rgb, 0.1);
    const paras: Para[] = [];
    if (c.title) paras.push({ kind: 'p', style: 'Body', runs: c.title });
    for (const b of c.body) {
      if (b.kind === 'p') paras.push(b);
      else paras.push(...this.flatten(b));
    }
    return paras.map((p) => this.para(p, width, { bar: c.color, fill })).join('');
  }

  private flatten(b: Block): Para[] {
    if (b.kind === 'p') return [b];
    if (b.kind === 'hr') return [];
    if (b.kind === 'callout') return [...(b.title ? [{ kind: 'p', style: 'Body', runs: b.title } as Para] : []), ...b.body.flatMap((x) => this.flatten(x))];
    return b.rows.map((row) => ({ kind: 'p', style: 'Body', runs: row.cells.flatMap((cell, i) => [...(i ? [{ text: '\t' }] : []), ...cell.flatMap((x) => (x.kind === 'p' ? x.runs : []))]) }) as Para);
  }

  private callout(c: Callout, width: number): string {
    const rgb = [0, 2, 4].map((i) => parseInt(c.color.slice(i, i + 2), 16)) as [number, number, number];
    const fill = tint(rgb, 0.1);
    const head: Para | undefined = c.title ? { kind: 'p', style: 'Body', runs: c.title } : undefined;
    const nil = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="nil"/>`).join('');
    return `<w:tbl><w:tblPr><w:tblW w:w="${width}" w:type="dxa"/><w:tblInd w:w="0" w:type="dxa"/><w:tblBorders>${nil}</w:tblBorders>`
      + `<w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="100" w:type="dxa"/><w:left w:w="${CALLOUT_PAD}" w:type="dxa"/><w:bottom w:w="100" w:type="dxa"/><w:right w:w="${CALLOUT_PAD}" w:type="dxa"/></w:tblCellMar></w:tblPr>`
      + `<w:tblGrid><w:gridCol w:w="${width}"/></w:tblGrid><w:tr>`
      + this.cell(c.body, width, `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>`, head)
      + '</w:tr></w:tbl>';
  }
}

function isPlain(b: Block): boolean {
  return b.kind === 'p' && b.style === 'Body' && !b.bold && !b.list && !b.quote && !b.shade;
}

export function writeDocx(doc: Doc, opts: WriteOptions = {}): Uint8Array {
  return new Writer(opts.template ?? TEMPLATE, opts.map ?? DEFAULT_MAP).build(doc);
}
