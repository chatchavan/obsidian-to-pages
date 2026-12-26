// Collects the set of files a note depends on. Pure; shared by plugin and CLI.
import { parseLinks, Resolver } from './links.ts';
import { withSuffix } from './rewrite.ts';

export interface VaultReader {
  /** All file paths in the vault, relative to the vault root, "/"-separated. */
  paths: string[];
  /** Reads a Markdown file's text. */
  read(path: string): Promise<string>;
}

export interface CollectOptions {
  /** How many hops of plain (non-embed) links to follow. 0 = embeds only. */
  linkDepth: number;
  /** Include non-Markdown files (images, PDFs, ...) that are embedded or linked. */
  attachments: boolean;
}

export type Reason = 'start' | 'embed' | 'link';

export interface CollectedFile {
  path: string;
  /** Number of plain-link hops from the start note (embeds don't add hops). */
  depth: number;
  reason: Reason;
  /** The file through which it was first reached. */
  via: string | null;
  isNote: boolean;
}

export interface CollectResult {
  files: CollectedFile[];
  /** Link targets that did not resolve, with the note that contains them. */
  missing: { target: string; from: string }[];
}

export const EMBEDS_ONLY: CollectOptions = { linkDepth: 0, attachments: true };
export const EMBEDS_AND_LINKS: CollectOptions = { linkDepth: 1, attachments: true };

const isNote = (p: string) => /\.md$/i.test(p);

/**
 * Breadth-first walk. Embedded notes are part of the note that embeds them, so they are
 * followed without limit and keep the embedder's depth; plain links add one hop and are
 * followed while depth < linkDepth.
 */
export async function collect(vault: VaultReader, start: string, opts: CollectOptions): Promise<CollectResult> {
  const resolver = new Resolver(vault.paths);
  const found = new Map<string, CollectedFile>();
  const missing: CollectResult['missing'] = [];
  const missingSeen = new Set<string>();
  found.set(start, { path: start, depth: 0, reason: 'start', via: null, isNote: true });

  // 0-1 BFS: embeds (cost 0) go to the front, links (cost 1) to the back.
  const queue: string[] = [start];
  const done = new Set<string>();
  while (queue.length) {
    const cur = queue.shift()!;
    if (done.has(cur)) continue;
    done.add(cur);
    const node = found.get(cur)!;
    if (!node.isNote) continue;
    const text = await vault.read(cur);
    for (const link of parseLinks(text)) {
      const depth = link.embed ? node.depth : node.depth + 1;
      if (!link.embed && depth > opts.linkDepth) continue;
      const target = resolver.resolve(link.target, cur);
      if (!target) {
        const key = link.target + '\u0000' + cur;
        if (!missingSeen.has(key)) { missingSeen.add(key); missing.push({ target: link.target, from: cur }); }
        continue;
      }
      if (target === cur) continue;
      const note = isNote(target);
      if (!note && !opts.attachments) continue;
      const prev = found.get(target);
      if (prev && prev.depth <= depth) continue;
      found.set(target, { path: target, depth, reason: link.embed ? 'embed' : 'link', via: cur, isNote: note });
      done.delete(target);
      if (link.embed) queue.unshift(target); else queue.push(target);
    }
  }
  const files = [...found.values()].sort((a, b) =>
    a.depth - b.depth || Number(b.reason === 'start') - Number(a.reason === 'start') || a.path.localeCompare(b.path));
  return { files, missing };
}

/** Destination path for a file copied into `destRoot`, keeping the vault's folder structure. */
export function destPath(destRoot: string, path: string): string {
  return destRoot.replace(/\/+$/, '') + '/' + path;
}

export interface CopyItem { from: string; to: string; isNote: boolean }

/**
 * Plans a flat copy: every file goes directly into `destRoot` (vault-relative or absolute,
 * "/"-separated) with `suffix` appended to its name. Clashing names get " 2", " 3", ...
 * Returns the items plus the original→new-path map that rewriteLinks() needs.
 */
export function planCopy(files: CollectedFile[], destRoot: string, suffix: string) {
  const renamed = new Map<string, string>();
  const used = new Set<string>();
  const root = destRoot.replace(/\/+$/, '');
  const items: CopyItem[] = files.map((f) => {
    const base = withSuffix(f.path.slice(f.path.lastIndexOf('/') + 1), suffix);
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = withSuffix(base, ' ' + n);
    used.add(name.toLowerCase());
    const to = root + '/' + name;
    renamed.set(f.path, to);
    return { from: f.path, to, isNote: f.isNote };
  });
  return { items, renamed };
}
