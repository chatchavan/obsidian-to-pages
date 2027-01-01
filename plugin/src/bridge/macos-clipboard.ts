// The macOS pasteboard through JXA (NSPasteboard). Electron's renderer `clipboard` module is deprecated, and
// navigator.clipboard can't write RTF or list private types such as Pages' com.apple.iWork.TSPNativeData.
import { execFile } from 'child_process';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';

function jxa(script: string, args: string[] = [], timeoutMs = 15000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('osascript', ['-l', 'JavaScript', '-e', script, ...args], { timeout: timeoutMs }, (err, stdout, stderr) => {
      if (err) reject(new Error(`osascript failed: ${stderr || err.message}`));
      else resolve(stdout.trim());
    });
  });
}

const WRITE = `ObjC.import('AppKit');
function run(argv) {
  const pb = $.NSPasteboard.generalPasteboard; pb.clearContents;
  const types = ['com.apple.webarchive', 'public.html', 'public.rtf', 'public.utf8-plain-text'];
  argv.forEach((p, i) => { if (p) pb.setDataForType($.NSData.dataWithContentsOfFile(p), types[i]); });
  return String(pb.changeCount);
}`;

/** Replaces the clipboard with the given flavors (any may be omitted). Returns the new change count. */
export async function writeClipboard(data: { webarchive?: Uint8Array; html?: string; rtf?: string; text?: string }): Promise<number> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'apple-bridge-clip-'));
  try {
    const files = await Promise.all((['webarchive', 'html', 'rtf', 'text'] as const).map(async (k) => {
      if (data[k] === undefined) return '';
      const f = path.join(dir, k);
      await fs.writeFile(f, data[k]!);
      return f;
    }));
    return Number(await jxa(WRITE, files));
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

const STATE = `ObjC.import('AppKit');
const pb = $.NSPasteboard.generalPasteboard;
JSON.stringify({ changeCount: Number(pb.changeCount), types: ObjC.deepUnwrap(pb.types) || [] });`;

export async function clipboardState(): Promise<{ changeCount: number; types: string[] }> {
  return JSON.parse(await jxa(STATE));
}

export const PAGES_NATIVE = 'com.apple.iWork.TSPNativeData';
