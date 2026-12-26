// Pure link parsing and resolution, shared by the Obsidian plugin and the Node CLI.
// No Obsidian or Node imports here.

export interface LinkRef {
  /** Link target without subpath (heading/block) and alias, e.g. "Folder/Note" or "image.png". */
  target: string;
  /** "#Heading" or "#^block" part, without the leading "#", or "" */
  subpath: string;
  embed: boolean;
}

/** Remove fenced code blocks, inline code and %% comments %% so links inside them are ignored. */
export function stripCode(md: string): string {
  return md
    .replace(/^(\s*)(```|~~~)[^\n]*\n[\s\S]*?^\s*\2[^\n]*$/gm, '')
    .replace(/%%[\s\S]*?%%/g, '')
    .replace(/`[^`\n]*`/g, '');
}

/** Remove a leading YAML frontmatter block. */
export function stripFrontmatter(md: string): string {
  return md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
}

const WIKI = /(!?)\[\[([^\]\n]+?)\]\]/g;
// [text](target) or ![alt](target); target may be <...> wrapped. Skip URLs with a scheme.
const MDLINK = /(!?)\[[^\]\n]*\]\(\s*(<[^>\n]+>|[^)\s]+)(?:\s+"[^"]*")?\s*\)/g;

export function parseLinks(md: string): LinkRef[] {
  const text = stripCode(stripFrontmatter(md));
  const out: LinkRef[] = [];
  for (const m of text.matchAll(WIKI)) {
    const inner = m[2].split('|')[0];
    out.push(split(inner, m[1] === '!'));
  }
  for (const m of text.matchAll(MDLINK)) {
    let t = m[2];
    if (t.startsWith('<')) t = t.slice(1, -1);
    if (/^[a-z][a-z0-9+.-]*:/i.test(t)) continue; // http:, obsidian:, mailto: ...
    try { t = decodeURIComponent(t); } catch { /* keep raw */ }
    out.push(split(t, m[1] === '!'));
  }
  return out.filter((l) => l.target !== '' || l.subpath !== '');
}

function split(s: string, embed: boolean): LinkRef {
  const i = s.indexOf('#');
  const target = (i >= 0 ? s.slice(0, i) : s).trim();
  const subpath = i >= 0 ? s.slice(i + 1).trim() : '';
  return { target, subpath, embed };
}

const dirname = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const basename = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const stripMd = (p: string) => p.replace(/\.md$/i, '');

/** Resolves link targets the way Obsidian does (approximately): exact path, relative path, then by file name. */
export class Resolver {
  private byPath = new Map<string, string>(); // lowercased path (with and without .md) -> path
  private byName = new Map<string, string[]>(); // lowercased basename (with and without .md) -> paths

  constructor(paths: string[]) {
    for (const p of paths) {
      const lower = p.toLowerCase();
      this.byPath.set(lower, p);
      if (/\.md$/i.test(p)) this.byPath.set(stripMd(lower), p);
      for (const key of new Set([basename(lower), stripMd(basename(lower))])) {
        const arr = this.byName.get(key) ?? [];
        arr.push(p);
        this.byName.set(key, arr);
      }
    }
  }

  resolve(target: string, sourcePath: string): string | null {
    if (target === '') return sourcePath; // [[#Heading]] = same file
    let t = target.replace(/^\/+/, '').toLowerCase();
    // Relative markdown links: ./x.md, ../x.md
    if (t.startsWith('./') || t.startsWith('../')) {
      const parts = dirname(sourcePath).toLowerCase().split('/').filter(Boolean);
      for (const seg of t.split('/')) {
        if (seg === '..') parts.pop();
        else if (seg !== '.') parts.push(seg);
      }
      t = parts.join('/');
    }
    const exact = this.byPath.get(t) ?? this.byPath.get(
      (dirname(sourcePath) ? dirname(sourcePath).toLowerCase() + '/' : '') + t);
    if (exact) return exact;
    if (t.includes('/')) {
      // Partial path "Folder/Note": match the path suffix.
      const cands = [...this.byPath.entries()].filter(([k]) => k.endsWith('/' + t)).map(([, v]) => v);
      if (cands.length) return pick([...new Set(cands)], sourcePath);
    }
    const cands = this.byName.get(basename(t));
    return cands ? pick(cands, sourcePath) : null;
  }
}

/** Ambiguous names: prefer the source's folder, then the shortest path (Obsidian's behaviour). */
function pick(cands: string[], sourcePath: string): string {
  if (cands.length === 1) return cands[0];
  const dir = dirname(sourcePath);
  const same = cands.find((c) => dirname(c) === dir);
  if (same) return same;
  return [...cands].sort((a, b) => a.split('/').length - b.split('/').length || a.length - b.length)[0];
}
