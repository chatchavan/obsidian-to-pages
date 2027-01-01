// Opens a .docx in Apple Pages and saves it as .pages via AppleScript (macOS only).
// Uses `open -b` + polling instead of AppleScript `open`, which can hang (see knowledge base: Apple Pages).
import { execFile } from 'child_process';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { LinkError, restoreLinks } from './pages-links.ts';

export const PAGES_ID = 'com.apple.Pages';

export function run(cmd: string, args: string[], timeoutMs = 60000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs }, (err, stdout, stderr) => {
      if (err?.killed) reject(new Error(`${cmd} did not answer within ${Math.round(timeoutMs / 1000)} s`));
      else if (err) reject(new Error(`${cmd} failed: ${(stderr || err.message).trim()}`));
      else resolve(stdout.trim());
    });
  });
}

export function osa(script: string, args: string[] = [], timeoutMs?: number): Promise<string> {
  return run('osascript', ['-e', script, ...args], timeoutMs);
}

/** "name.pages", or "name 2.pages", ... — never overwrites. */
export async function uniquePath(dir: string, name: string, ext: string): Promise<string> {
  for (let n = 1; ; n++) {
    const p = path.join(dir, `${name}${n === 1 ? '' : ' ' + n}${ext}`);
    try { await fs.access(p); } catch { return p; }
  }
}

/** File names can't contain "/" or ":" on macOS. */
export function safeName(s: string): string {
  return s.replace(/[/:]/g, '-').trim() || 'Untitled';
}

/** What an osascript error says about Pages, or null if it says nothing we know. */
export function explainPagesError(msg: string): { kind: 'permission' | 'broken' | 'silent'; text: string } | null {
  if (/-1743\b/.test(msg)) {
    return { kind: 'permission', text: 'Obsidian may not control Pages. Allow it in System Settings › Privacy & Security › Automation.' };
  }
  if (/-17(08|28)\b/.test(msg)) {
    return { kind: 'broken', text: `Pages is running but no longer handles documents (error ${msg.match(/-17(?:08|28)\b/)![0]}). Quit Pages, open it again and retry.` };
  }
  if (/did not answer within|-1712\b/.test(msg)) {
    return { kind: 'silent', text: 'Pages doesn\'t answer. If macOS asks whether Obsidian may control Pages, allow it. Otherwise quit Pages, open it again and retry.' };
  }
  return null;
}

/** An error from a command to Pages, with what to do about it. */
function pagesError(e: unknown): Error {
  const msg = (e as Error).message;
  const known = explainPagesError(msg);
  return new Error(known ? known.text : msg);
}

/** Pages needs a moment to start, and may refuse document commands until then. After this long it's a lasting error. */
const BROKEN_MS = 10000;

/**
 * Polls `ask` (name of the open document, or "") until the document is open. Stops early on an error that
 * waiting won't fix, and always says what Pages answered last.
 */
export async function waitForDocument(
  ask: () => Promise<string>, timeoutS: number,
  unsaved = true,
  clock = { now: () => Date.now(), sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) },
): Promise<string> {
  const start = clock.now();
  let brokenSince: number | null = null;
  let last = '';
  while (clock.now() - start < timeoutS * 1000) {
    await clock.sleep(500);
    try {
      const name = await ask();
      if (name) return name;
      last = '';
      brokenSince = null;
    } catch (e) {
      const known = explainPagesError((e as Error).message);
      last = known?.text ?? (e as Error).message;
      if (known?.kind === 'broken') brokenSince ??= clock.now(); else brokenSince = null;
      if (known?.kind === 'permission' || (brokenSince !== null && clock.now() - brokenSince >= BROKEN_MS)) break;
    }
  }
  throw new Error(`${last || `Pages did not open the document within ${timeoutS} s.`}\nThe document may already be open in Pages${unsaved ? ', unsaved' : ''}.`);
}

/** `open -b` the file in Pages and wait until it is open (AppleScript `open` can hang). Returns the document's name. */
export async function openInPages(file: string, timeoutS = 60): Promise<string> {
  await run('open', ['-b', PAGES_ID, file]);
  // A .pages document's name includes the extension, an imported .docx has none.
  const name = path.basename(file);
  return waitForDocument(() => osa([
    'on run argv',
    'tell application id "com.apple.Pages"',
    'repeat with n in argv',
    'if exists document (contents of n) then return contents of n',
    'end repeat',
    'end tell',
    'return ""',
    'end run',
  ].join('\n'), [name, name.replace(/\.[^.]+$/, '')], 10000), timeoutS, !file.endsWith('.pages'));
}

export const SAVE = `on run argv
tell application id "com.apple.Pages"
set d to document (item 1 of argv)
save d in POSIX file (item 2 of argv)
if (item 3 of argv) is "close" then
-- Saving renames the document, so the first reference may no longer find it.
try
close d saving no
on error
try
close document (item 4 of argv) saving no
on error
close document (item 5 of argv) saving no
end try
end try
else
activate
end if
end tell
end run`;

/**
 * Has Pages import `docx` and save it as `outPath` (.pages), and leaves that document open in Pages. Returns its name.
 * `links` (made-up → original address, from `prepareLinks`): Pages closes the document, the addresses are
 * replaced in the file, and Pages opens it again. If that fails the file is removed and `LinkError` is thrown.
 */
export async function docxToPages(docx: Uint8Array, outPath: string, links: Map<string, string>, onProgress?: (msg: string) => void): Promise<string> {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'obsidian-to-pages-'));
  // Unique temp name so an already open document with the note's name can't be mistaken for this one.
  const tmp = path.join(tmpDir, `obsidian-to-pages-${Date.now()}.docx`);
  await fs.writeFile(tmp, docx);
  try {
    onProgress?.('Opening in Pages…');
    const docName = await openInPages(tmp);
    onProgress?.('Saving as .pages…');
    try {
      const saved = path.basename(outPath);
      await osa(SAVE, [docName, outPath, links.size ? 'close' : 'show', saved, saved.replace(/\.pages$/, '')], 120000);
    } catch (e) {
      // With links the file would still have the made-up addresses.
      if (links.size) await fs.rm(outPath, { force: true }).catch(() => {});
      throw new Error(`${pagesError(e).message}\nThe document may still be open in Pages.`);
    }
    if (!links.size) return path.basename(outPath);
    onProgress?.('Adding links…');
    await restoreLinksInFile(outPath, links);
    return await openInPages(outPath).catch((e) => { throw new Error(`The document was saved, but Pages did not open it again.\n${(e as Error).message}`); });
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Never leaves a file with made-up addresses behind. */
export async function restoreLinksInFile(file: string, links: Map<string, string>): Promise<void> {
  const next = path.join(path.dirname(file), `.${path.basename(file)}.tmp`);
  try {
    await fs.writeFile(next, restoreLinks(await fs.readFile(file), links));
    await fs.rename(next, file);
  } catch (e) {
    await fs.rm(next, { force: true }).catch(() => {});
    await fs.rm(file, { force: true });
    throw e instanceof LinkError ? e : new LinkError((e as Error).message);
  }
}
