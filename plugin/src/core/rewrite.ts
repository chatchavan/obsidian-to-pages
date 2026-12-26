// Renaming copied files with a suffix and rewiring links in the copies. Pure.
import { Resolver } from './links.ts';

const basename = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const dirname = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

/** "a/Note.md" + " (copy)" -> "a/Note (copy).md"; "img.png" -> "img (copy).png". */
export function withSuffix(path: string, suffix: string): string {
  if (!suffix) return path;
  const b = basename(path);
  const dot = b.lastIndexOf('.');
  const nb = dot > 0 ? b.slice(0, dot) + suffix + b.slice(dot) : b + suffix;
  return (dirname(path) ? dirname(path) + '/' : '') + nb;
}

/** Ranges of fenced code, inline code and %% comments %%, where links must not be touched. */
function protectedRanges(md: string): [number, number][] {
  const out: [number, number][] = [];
  const re = /^(\s*)(```|~~~)[^\n]*\n[\s\S]*?^\s*\2[^\n]*$|%%[\s\S]*?%%|`[^`\n]*`/gm;
  for (const m of md.matchAll(re)) out.push([m.index!, m.index! + m[0].length]);
  return out;
}

/**
 * Rewrites links in `md` (the text of `sourcePath`, an original vault path) so that links to files in
 * `renamed` (original path -> new path) point at the new names. Wikilinks to other files are left alone
 * (they resolve by name); Markdown links to other files become vault-absolute paths.
 * Wikilinks without an alias get the old display text as alias, so the rendered text does not change.
 */
export function rewriteLinks(md: string, sourcePath: string, resolver: Resolver, renamed: Map<string, string>): string {
  const ranges = protectedRanges(md);
  const inCode = (i: number) => ranges.some(([a, b]) => i >= a && i < b);
  const isMd = (p: string) => /\.md$/i.test(p);

  md = md.replace(/(!?)\[\[([^\]\n]+?)\]\]/g, (all, bang: string, inner: string, idx: number) => {
    if (inCode(idx)) return all;
    const bar = inner.indexOf('|');
    const linkPart = bar >= 0 ? inner.slice(0, bar) : inner;
    const alias = bar >= 0 ? inner.slice(bar) : ''; // includes "|"
    const hash = linkPart.indexOf('#');
    const target = (hash >= 0 ? linkPart.slice(0, hash) : linkPart).trim();
    const sub = hash >= 0 ? linkPart.slice(hash) : '';
    if (!target) return all;
    const resolved = resolver.resolve(target, sourcePath);
    const np = resolved && renamed.get(resolved);
    if (!np || basename(np) === basename(resolved)) return all;
    const newTarget = isMd(np) ? basename(np).replace(/\.md$/i, '') : basename(np);
    // Keep the old visible text for plain links; embeds show content, not the name.
    let a = alias;
    if (!a && !bang) a = '|' + (hash >= 0 && !target ? linkPart : linkPart.replace(/#\^?/, ' > ').trim());
    return `${bang}[[${newTarget}${sub}${a}]]`;
  });

  md = md.replace(/(!?\[[^\]\n]*\]\(\s*)(<[^>\n]+>|[^)\s]+)/g, (all, head: string, rawT: string, idx: number) => {
    if (inCode(idx)) return all;
    const angle = rawT.startsWith('<');
    let t = angle ? rawT.slice(1, -1) : rawT;
    if (/^[a-z][a-z0-9+.-]*:/i.test(t)) return all;
    const hash = t.indexOf('#');
    const sub = hash >= 0 ? t.slice(hash) : '';
    t = hash >= 0 ? t.slice(0, hash) : t;
    let decoded = t;
    try { decoded = decodeURIComponent(t); } catch { /* raw */ }
    const resolved = decoded && resolver.resolve(decoded, sourcePath);
    if (!resolved) return all;
    const np = renamed.get(resolved);
    // Copied file: it now sits next to the copy, so its bare name is the path.
    // Not copied: the copy moved, so a relative path would break; use the vault-absolute path.
    let newDecoded: string;
    if (np) {
      const nb = basename(np);
      newDecoded = /\.[^/.]+$/.test(basename(decoded)) ? nb : nb.replace(/\.md$/i, '');
    } else {
      newDecoded = resolved;
      if (newDecoded === decoded) return all;
    }
    const encoded = t !== decoded || /\s/.test(newDecoded) && !angle;
    const out = encoded ? newDecoded.split('/').map(encodeURIComponent).join('/') : newDecoded;
    return head + (angle ? `<${out}${sub}>` : out + sub);
  });
  return md;
}
