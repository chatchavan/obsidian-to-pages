// Intermediate representation between Obsidian's rendered HTML and the .docx writer.
// Plain data (JSON-serialisable except image bytes) so the writer can be tested in Node.

export interface ImageData {
  /** PNG or JPEG bytes. */
  data: Uint8Array;
  type: 'png' | 'jpg' | 'gif';
  /** Display size in points. */
  width: number;
  height: number;
}

export interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  underline?: boolean;
  code?: boolean;
  /** Hex "RRGGBB" background for ==highlight==. */
  highlight?: string;
  /** Hex "RRGGBB" text colour (Fast Text Color, list-callout markers, callout titles). */
  color?: string;
  /** Real hyperlink (external URLs only). */
  link?: string;
  /** Internal link: styled like a link but not linked. */
  fakeLink?: boolean;
  /** Footnote body; the run's text is ignored. */
  footnote?: Block[];
  image?: ImageData;
  /** An image whose `image` is set once the picture has loaded (or `text`, if that fails). */
  isImage?: boolean;
  /** Line break inside a paragraph. */
  br?: boolean;
}

export type ParaStyle = 'Title' | 'H1' | 'H2' | 'H3' | 'H4' | 'Body' | 'Code';

export interface ListInfo {
  ordered: boolean;
  /** 0-based nesting level. */
  level: number;
  /** Identifies one <ol>/<ul>, so numbered lists restart per list. */
  listId: number;
}

export interface Para {
  kind: 'p';
  style: ParaStyle;
  runs: Run[];
  /** H5/H6 become bold body text. */
  bold?: boolean;
  list?: ListInfo;
  /** Hex background for the paragraph (list callouts). */
  shade?: string;
  /** Blockquote nesting depth (indent + bar). */
  quote?: number;
  /** Table-cell alignment. */
  align?: 'center' | 'right';
}

export interface Table {
  kind: 'table';
  rows: { header: boolean; cells: Block[][] }[];
  /** Per-column alignment. */
  align: ('left' | 'center' | 'right')[];
}

export interface Callout {
  kind: 'callout';
  /** Hex "RRGGBB" callout colour. */
  color: string;
  icon?: ImageData;
  /** Absent when |no-title. */
  title?: Run[];
  body: Block[];
}

export interface Rule { kind: 'hr' }

export type Block = Para | Table | Callout | Rule;

export interface Doc {
  title: string;
  blocks: Block[];
}

/** Blend an "r,g,b" colour over white at the given opacity, as hex. */
export function tint(rgb: [number, number, number], alpha: number): string {
  return rgb.map((c) => Math.round(255 - (255 - c) * alpha).toString(16).padStart(2, '0')).join('').toUpperCase();
}

export function hex(rgb: [number, number, number]): string {
  return rgb.map((c) => c.toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** Parses "#rrggbb", "#rgb", "rgb(1, 2, 3)", "rgba(...)" or "1, 2, 3". */
export function parseRgb(s: string): [number, number, number] | null {
  s = s.trim();
  const h = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (h) {
    const x = h[1].length === 3 ? h[1].replace(/./g, '$&$&') : h[1];
    return [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16)) as [number, number, number];
  }
  const m = s.match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
