// Node CLI: copy a note plus the notes/attachments it depends on into a folder.
// Usage: node dist/copy-bundle.mjs <vault> <note path in vault> <dest folder> [--links N] [--no-attachments] [--dry-run] [--obsidian-config] [--suffix S]
// --suffix defaults to " (copy)" when the destination is inside the vault, else "".
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { collect, planCopy } from '../core/collect.ts';
import { Resolver } from '../core/links.ts';
import { rewriteLinks } from '../core/rewrite.ts';

async function listFiles(root: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(rel: string) {
    for (const e of await fs.readdir(path.join(root, rel), { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue; // .obsidian, .trash, .DS_Store
      const p = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) await walk(p);
      else if (e.isFile()) out.push(p);
    }
  }
  await walk('');
  return out;
}

function usage(msg?: string): never {
  if (msg) console.error(msg);
  console.error('Usage: copy-bundle <vault> <note path in vault> <dest folder> [--links N] [--no-attachments] [--dry-run] [--obsidian-config] [--suffix S]');
  process.exit(2);
}

async function main() {
  const args = process.argv.slice(2);
  const pos: string[] = [];
  let linkDepth = 1, attachments = true, dry = false, obsConfig = false;
  let suffix: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--links') linkDepth = Number(args[++i]);
    else if (a === '--no-attachments') attachments = false;
    else if (a === '--dry-run') dry = true;
    else if (a === '--obsidian-config') obsConfig = true;
    else if (a === '--suffix') suffix = args[++i];
    else if (a.startsWith('--')) usage('Unknown option ' + a);
    else pos.push(a);
  }
  if (pos.length !== 3 || !Number.isInteger(linkDepth) || linkDepth < 0) usage();
  const [vault, note, destArg] = pos;
  const dest = path.resolve(vault, destArg); // relative dest = inside the vault
  const paths = await listFiles(vault);
  const start = note.replace(/^\/+/, '');
  if (!paths.includes(start)) usage('Note not found in vault: ' + start);
  const destRel = path.relative(path.resolve(vault), dest);
  const inVault = !destRel.startsWith('..') && !path.isAbsolute(destRel);
  // Never re-collect from an earlier copy inside the vault.
  const visible = inVault ? paths.filter((p) => !(p + '/').startsWith(destRel + '/')) : paths;

  const res = await collect({ paths: visible, read: (p) => fs.readFile(path.join(vault, p), 'utf8') }, start, { linkDepth, attachments });
  for (const f of res.files) console.log(`${f.depth} ${f.reason.padEnd(5)} ${f.path}`);
  for (const m of res.missing) console.log(`missing: "${m.target}" in ${m.from}`);
  console.log(`${res.files.length} files, ${res.missing.length} unresolved links`);
  if (dry) return;
  const { items, renamed } = planCopy(res.files, dest, suffix ?? (inVault ? ' (copy)' : ''));
  const resolver = new Resolver(visible);
  for (const it of items) {
    await fs.mkdir(path.dirname(it.to), { recursive: true });
    if (it.isNote) {
      const text = await fs.readFile(path.join(vault, it.from), 'utf8');
      await fs.writeFile(it.to, rewriteLinks(text, it.from, resolver, renamed));
    } else {
      await fs.copyFile(path.join(vault, it.from), it.to);
    }
  }
  if (obsConfig) await copyObsidianConfig(vault, dest);
  console.log('Copied to ' + dest);
}

/** Config that makes the copy render like the source vault: appearance, snippets, callout plugins. */
export const CONFIG_FILES = ['app.json', 'appearance.json', 'core-plugins.json', 'community-plugins.json', 'types.json'];
export const CONFIG_DIRS = ['snippets', 'themes', 'plugins'];

async function copyObsidianConfig(vault: string, dest: string) {
  const src = path.join(vault, '.obsidian'), to = path.join(dest, '.obsidian');
  await fs.mkdir(to, { recursive: true });
  for (const f of CONFIG_FILES) await fs.copyFile(path.join(src, f), path.join(to, f)).catch(() => {});
  for (const d of CONFIG_DIRS) await fs.cp(path.join(src, d), path.join(to, d), { recursive: true }).catch(() => {});
}

main().catch((e) => { console.error(e); process.exit(1); });
