// styles.xml and numbering.xml generated from the Pages template's styles (template-styles.json).
// Rules found in the import spike:
// - Word "Normal" becomes Pages "Body"; never define a style named "Body" (it would become "Body A").
// - A character style named "Code" is dropped by Pages, so it is written as "Inline code".
// - "Hyperlink" maps to Pages' built-in "Link".
// - Lists map to named Pages list styles only through numbering-type styles with styleLink/numStyleLink.
import templateStyles from './template-styles.json' with { type: 'json' };

export interface CharProps {
  font?: string; size?: number; bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; color?: string;
}
export interface ParaProps extends CharProps {
  keepNext?: boolean; lineMult?: number; spaceBefore?: number; spaceAfter?: number; align?: string; outlineLevel?: number;
}
export interface ListStyle { kind: string; chars: string[]; formats: string[]; indent: number[]; textIndentEm: number[] }
export interface TemplateStyles {
  source: string;
  paragraph: Record<string, ParaProps>;
  character: Record<string, CharProps>;
  list: Record<string, ListStyle>;
}

export const TEMPLATE = templateStyles as unknown as TemplateStyles;

/** Obsidian element → Pages paragraph style name. */
export interface StyleMap {
  title: string; h1: string; h2: string; h3: string; h4: string; quote: string; footnote: string;
  bulletList: string; numberList: string;
}

export const DEFAULT_MAP: StyleMap = {
  title: 'Title', h1: 'Heading', h2: 'Heading 2', h3: 'Heading 3 Bold', h4: 'Heading 4',
  quote: 'Quotes', footnote: 'Footnote', bulletList: 'Bullet', numberList: 'Numbered',
};

/**
 * Used when the template lacks a mapped style. The 2026-11-28 template's own "Heading 3" is 7 pt grey,
 * so Obsidian H3/H4 get added bold styles instead (the template's Heading 3 stays untouched).
 */
const FALLBACK_PARA: Record<string, ParaProps> = {
  'Heading 3 Bold': { font: 'Helvetica Neue', size: 11, bold: true, keepNext: true, spaceBefore: 14, color: '000000', outlineLevel: 2 },
  'Heading 4': { font: 'Helvetica Neue', size: 11, bold: true, keepNext: true, spaceBefore: 10, color: '000000', outlineLevel: 3 },
  Quotes: { font: 'Helvetica Neue', size: 11, italic: true },
  Footnote: { font: 'Helvetica Neue', size: 9 },
};
const BODY_FALLBACK: ParaProps = { font: 'Helvetica Neue', size: 11, lineMult: 1.1, color: '000000' };

export const BODY_ID = 'Normal';
export const CODE_ID = 'InlineCode';
export const LINK_ID = 'Hyperlink';

/** docx styleId for a Pages paragraph style name. Ids with spaces work in Pages. */
export function paraStyleId(name: string): string {
  return name === 'Body' ? BODY_ID : name;
}

export function esc(s: string): string {
  return s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function rPr(p: CharProps): string {
  let x = '';
  if (p.font) x += `<w:rFonts w:ascii="${esc(p.font)}" w:hAnsi="${esc(p.font)}" w:eastAsia="${esc(p.font)}" w:cs="${esc(p.font)}"/>`;
  if (p.bold !== undefined) x += `<w:b w:val="${p.bold ? 1 : 0}"/>`;
  if (p.italic !== undefined) x += `<w:i w:val="${p.italic ? 1 : 0}"/>`;
  if (p.strike) x += '<w:strike w:val="1"/>';
  if (p.color) x += `<w:color w:val="${p.color}"/>`;
  if (p.size) x += `<w:sz w:val="${Math.round(p.size * 2)}"/><w:szCs w:val="${Math.round(p.size * 2)}"/>`;
  // Underline colour "auto": without it Pages sets the underline colour to black on import, which differs
  // from the template's styles and marks pasted paragraphs as overridden ("Heading 2*"). Verified 2026-11-29.
  if (p.underline !== undefined) x += `<w:u w:val="${p.underline ? 'single' : 'none'}" w:color="auto"/>`;
  return x ? `<w:rPr>${x}</w:rPr>` : '';
}

function pPr(p: ParaProps): string {
  let x = '';
  if (p.keepNext) x += '<w:keepNext w:val="1"/>';
  const before = Math.round((p.spaceBefore ?? 0) * 20), after = Math.round((p.spaceAfter ?? 0) * 20);
  const line = Math.round(240 * (p.lineMult ?? 1));
  x += `<w:spacing w:before="${before}" w:after="${after}" w:line="${line}" w:lineRule="auto"/>`;
  if (p.align && p.align !== 'left') x += `<w:jc w:val="${p.align}"/>`;
  if (p.outlineLevel !== undefined) x += `<w:outlineLvl w:val="${p.outlineLevel}"/>`;
  return `<w:pPr>${x}</w:pPr>`;
}

const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

export function stylesXml(t: TemplateStyles, map: StyleMap): string {
  const paras: Record<string, ParaProps> = { ...t.paragraph };
  for (const name of Object.values(map)) {
    if (!(name in paras) && !(name in t.list) && FALLBACK_PARA[name]) paras[name] = FALLBACK_PARA[name];
  }
  const body = paras.Body ?? BODY_FALLBACK;
  let x = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${W_NS}>`;
  x += `<w:docDefaults><w:rPrDefault>${rPr({ font: body.font ?? 'Helvetica Neue', size: body.size ?? 11 })}</w:rPrDefault><w:pPrDefault/></w:docDefaults>`;
  x += `<w:style w:type="paragraph" w:default="1" w:styleId="${BODY_ID}"><w:name w:val="Normal"/><w:next w:val="${BODY_ID}"/>${pPr(body)}${rPr({ underline: false, ...body })}</w:style>`;
  for (const [name, p] of Object.entries(paras)) {
    if (name === 'Body') continue;
    x += `<w:style w:type="paragraph" w:styleId="${esc(paraStyleId(name))}"><w:name w:val="${esc(name)}"/><w:basedOn w:val="${BODY_ID}"/><w:next w:val="${BODY_ID}"/>${pPr(p)}${rPr({ underline: false, ...p })}</w:style>`;
  }
  for (const [name, p] of Object.entries(t.character)) {
    if (name === 'None' || name === 'Link' || name === 'Code') continue;
    x += `<w:style w:type="character" w:styleId="${esc(name)}"><w:name w:val="${esc(name)}"/>${rPr(p)}</w:style>`;
  }
  x += `<w:style w:type="character" w:styleId="${LINK_ID}"><w:name w:val="Hyperlink"/>${rPr(t.character.Link ?? { color: '0096FF', underline: true })}</w:style>`;
  x += `<w:style w:type="character" w:styleId="${CODE_ID}"><w:name w:val="Inline code"/>${rPr(t.character.Code ?? { font: 'Menlo', size: 9, color: '929292' })}</w:style>`;
  for (const name of Object.keys(t.list)) {
    if (name === 'None' || name === 'Image') continue;
    x += `<w:style w:type="numbering" w:styleId="List ${esc(name)}"><w:name w:val="${esc(name)}"/><w:pPr><w:numPr><w:numId w:val="${listNumIds(t)[name].base}"/></w:numPr></w:pPr></w:style>`;
  }
  return x + '</w:styles>';
}

/** Stable numIds: for list style k (1-based), base num = 2k-1 (style definition), use num = 2k (paragraphs). */
export function listNumIds(t: TemplateStyles): Record<string, { base: number; use: number; abstract: number }> {
  const out: Record<string, { base: number; use: number; abstract: number }> = {};
  let k = 0;
  for (const name of Object.keys(t.list)) {
    if (name === 'None' || name === 'Image') continue;
    k++;
    out[name] = { base: 2 * k - 1, use: 2 * k, abstract: 2 * k - 1 };
  }
  return out;
}

function at<T>(arr: T[], i: number, extend?: (last: T, prev: T | undefined, steps: number) => T): T | undefined {
  if (i < arr.length) return arr[i];
  if (!arr.length) return undefined;
  return extend ? extend(arr[arr.length - 1], arr[arr.length - 2], i - arr.length + 1) : arr[arr.length - 1];
}

function levelXml(style: ListStyle, lvl: number, fontSize: number): string {
  const step = (last: number, prev: number | undefined, n: number) => last + (prev === undefined ? 18 : last - prev) * n;
  const indentPt = at(style.indent, lvl, step) ?? lvl * 18;
  const textEm = at(style.textIndentEm, lvl) ?? 1;
  const hanging = Math.round(textEm * fontSize * 20);
  const left = Math.round(indentPt * 20) + hanging;
  let fmt = 'bullet', text = '•';
  if (style.kind === 'number') {
    fmt = at(style.formats, lvl) ?? 'decimal';
    text = `%${lvl + 1}.`;
  } else {
    text = at(style.chars, lvl) ?? '•';
  }
  return `<w:lvl w:ilvl="${lvl}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:suff w:val="tab"/><w:lvlText w:val="${esc(text)}"/><w:lvlJc w:val="left"/>`
    + `<w:pPr><w:ind w:left="${left}" w:hanging="${hanging}"/></w:pPr></w:lvl>`;
}

/**
 * numbering.xml: per list style an abstractNum with styleLink (the definition) and one with
 * numStyleLink (what paragraphs use). `restarts` lists extra numIds (> 1000) that restart a
 * numbered list style at 1.
 */
export function numberingXml(t: TemplateStyles, restarts: { numId: number; style: string }[]): string {
  const ids = listNumIds(t);
  const fontSize = t.paragraph.Body?.size ?? 11;
  let abs = '', nums = '';
  for (const [name, id] of Object.entries(ids)) {
    const style = t.list[name];
    let levels = '';
    for (let l = 0; l < 9; l++) levels += levelXml(style, l, fontSize);
    abs += `<w:abstractNum w:abstractNumId="${id.abstract}"><w:multiLevelType w:val="hybridMultilevel"/><w:styleLink w:val="List ${esc(name)}"/>${levels}</w:abstractNum>`;
    abs += `<w:abstractNum w:abstractNumId="${id.abstract + 1}"><w:multiLevelType w:val="hybridMultilevel"/><w:numStyleLink w:val="List ${esc(name)}"/></w:abstractNum>`;
    nums += `<w:num w:numId="${id.base}"><w:abstractNumId w:val="${id.abstract}"/></w:num>`;
    nums += `<w:num w:numId="${id.use}"><w:abstractNumId w:val="${id.abstract + 1}"/></w:num>`;
  }
  for (const r of restarts) {
    const id = ids[r.style];
    if (!id) continue;
    nums += `<w:num w:numId="${r.numId}"><w:abstractNumId w:val="${id.abstract + 1}"/>`
      + Array.from({ length: 9 }, (_, l) => `<w:lvlOverride w:ilvl="${l}"><w:startOverride w:val="1"/></w:lvlOverride>`).join('')
      + '</w:num>';
  }
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering ${W_NS}>${abs}${nums}</w:numbering>`;
}
