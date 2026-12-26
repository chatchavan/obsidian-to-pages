// Opens a .docx in Apple Pages and saves it as .pages via AppleScript (macOS only).
// Uses `open -b` + polling instead of AppleScript `open`, which can hang (see knowledge base: Apple Pages).
import { execFile } from 'child_process';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';

export const PAGES_ID = 'com.apple.Pages';

export function run(cmd: string, args: string[], timeoutMs = 60000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${cmd} failed: ${stderr || err.message}`));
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

/**
 * Writes `docx` to a temp file, opens it in Pages, saves it as `outPath` (.pages) and leaves the
 * document open in Pages. Returns `outPath`.
 */
export async function docxToPages(docx: Uint8Array, outPath: string, onProgress?: (msg: string) => void): Promise<string> {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'obsidian-to-pages-'));
  // Unique temp name so an already open document with the note's name can't be mistaken for this one.
  const docName = `obsidian-to-pages-${Date.now()}`;
  const tmp = path.join(tmpDir, docName + '.docx');
  await fs.writeFile(tmp, docx);
  try {
    onProgress?.('Opening in Pages…');
    await openInPages(tmp, docName);
    onProgress?.('Saving as .pages…');
    await osa([
      'on run argv',
      'tell application id "com.apple.Pages"',
      'set d to document (item 1 of argv)',
      'save d in POSIX file (item 2 of argv)',
      'activate',
      'end tell',
      'end run',
    ].join('\n'), [docName, outPath], 120000);
    return outPath;
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

/** `open -b` the file in Pages and wait until a document named `docName` exists (AppleScript `open` can hang). */
export async function openInPages(file: string, docName: string, timeoutS = 60): Promise<void> {
  await run('open', ['-b', PAGES_ID, file]);
  for (let i = 0; i < timeoutS * 2; i++) {
    await new Promise((r) => setTimeout(r, 500));
    try {
      if ((await osa('on run argv\ntell application id "com.apple.Pages" to return exists document (item 1 of argv)\nend run', [docName], 10000)) === 'true') return;
    } catch { /* Pages still launching */ }
  }
  throw new Error(`Pages did not open the document within ${timeoutS} s.`);
}
