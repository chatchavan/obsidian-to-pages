// Copy for Pages with named styles: only Pages itself can put its styles on the clipboard (its private
// com.apple.iWork.TSPNativeData), and pasting that into a template document keeps the named styles
// (verified 2026-11-29). So: docx → open in Pages → ⌘A ⌘C → close without saving → back to Obsidian.
// Pages' AppleScript has no select/copy, so the keys go through System Events, which needs Accessibility
// for Obsidian (osascript runs as its child).
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { docxToPages, osa, openInPages } from '../pages.ts';
import { PAGES_NATIVE, clipboardState } from './macos-clipboard.ts';

export class AccessibilityError extends Error {}

const COPY_ALL = `on run argv
set docName to item 1 of argv
set stem to item 2 of argv
tell application id "com.apple.Pages"
  activate
  try
    set index of (first window whose name contains stem) to 1
  end try
end tell
delay 0.4
tell application "System Events"
  keystroke "a" using command down
  delay 0.2
  keystroke "c" using command down
end tell
end run`;

const CLOSE = `on run argv
tell application id "com.apple.Pages" to close document (item 1 of argv) saving no
end run`;

/** True if osascript's error says it may not send keystrokes. */
export function isAccessibilityError(msg: string): boolean {
  return /not allowed to send keystrokes|assistive access|\(1002\)|-25211|-1719/i.test(msg);
}

/**
 * Puts the docx's content on the clipboard as Pages' own data. `returnTo`: bundle id to activate afterwards.
 * `links`: as in `docxToPages`; the content is then copied from a temporary .pages file that has the app links.
 */
export async function docxToPagesClipboard(docx: Uint8Array, returnTo: string, links: Map<string, string>, onProgress?: (msg: string) => void): Promise<void> {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'apple-bridge-'));
  const stem = `apple-bridge-${Date.now()}`;
  let docName = '';
  try {
    if (links.size) docName = await docxToPages(docx, path.join(tmpDir, `${stem}.pages`), links, onProgress);
    else {
      onProgress?.('Opening in Pages…');
      const tmp = path.join(tmpDir, `${stem}.docx`);
      await fs.writeFile(tmp, docx);
      docName = await openInPages(tmp, 30);
    }
    const before = (await clipboardState()).changeCount;
    onProgress?.('Copying in Pages…');
    try {
      await osa(COPY_ALL, [docName, stem], 15000);
    } catch (e) {
      const msg = (e as Error).message;
      throw isAccessibilityError(msg) ? new AccessibilityError(msg) : e;
    }
    for (let i = 0; i < 25; i++) {
      const s = await clipboardState();
      if (s.changeCount > before && s.types.includes(PAGES_NATIVE)) return;
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error('Pages did not put its content on the clipboard.');
  } finally {
    if (docName) await osa(CLOSE, [docName], 15000).catch(() => {});
    await osa(`tell application id "${returnTo}" to activate`, [], 10000).catch(() => {});
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
