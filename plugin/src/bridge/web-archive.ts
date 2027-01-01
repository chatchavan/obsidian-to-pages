// The flavor that carries pictures: a web archive holds the HTML plus the image files. Mail sends data: URIs on
// unchanged inside the HTML, where the recipient doesn't see them (verified 2027-01-01), so pictures are
// never left as data: URIs in public.html; that flavor says "[image: name]" instead, which shows at once if an app reads it.
import { execFile } from 'child_process';

export const WEB_ARCHIVE = 'com.apple.webarchive';

/** An <img> tag; quoted values may contain ">". */
const IMG = /<img\b(?:[^>"]|"[^"]*")*>/gi;
const DATA = /\ssrc="data:(image\/(png|jpeg|gif));base64,([^"]*)"/i;

interface Picture { url: string; mime: string; base64: string }

/** HTML without the pictures that it carries as data: URIs (for RTF: `textutil` drops images anyway). */
export function withoutPictures(html: string): string {
  return html.replace(IMG, (tag) => (DATA.test(tag) ? '' : tag));
}

/** Splits HTML with data: pictures into HTML with placeholders and a web archive (XML property list), if it has any. */
export function splitPictures(html: string, uuid: () => string = () => crypto.randomUUID()): { html: string; archive?: string } {
  const pics = new Map<string, Picture>();
  const withUrls = html.replace(IMG, (tag) => {
    const m = tag.match(DATA);
    if (!m) return tag;
    const [, mime, type, base64] = m;
    let p = pics.get(base64);
    if (!p) {
      const stem = nameOf(tag).replace(/\.[a-z0-9]+$/i, '').replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'image';
      // Made-up address, as WebKit uses for pasted pictures. It only links the <img> to its file in the archive.
      p = { url: `webkit-fake-url://${uuid()}/${encodeURIComponent(stem)}.${type === 'jpeg' ? 'jpg' : type}`, mime, base64 };
      pics.set(base64, p);
    }
    const { url } = p;
    return tag.replace(DATA, () => ` src="${url}"`);
  });
  if (!pics.size) return { html };
  const placeholders = html.replace(IMG, (tag) => (DATA.test(tag) ? `[image: ${nameOf(tag) || 'image'}]` : tag));
  return { html: placeholders, archive: archivePlist(withUrls, [...pics.values()]) };
}

/** The alt attribute, still escaped as in the HTML, so it can go back into HTML. */
const nameOf = (tag: string) => (tag.match(/\salt="([^"]*)"/i)?.[1] ?? '').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function archivePlist(html: string, pics: Picture[]): string {
  const doc = `<html><head><meta charset="utf-8"></head><body>${html.replace(/^<meta[^>]*>/, '')}</body></html>`;
  const s = (k: string, v: string) => `<key>${k}</key><string>${v.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</string>`;
  const data = (base64: string) => `<key>WebResourceData</key><data>${base64}</data>`;
  const base64 = Buffer.from(doc, 'utf8').toString('base64');
  return '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n'
    + `<plist version="1.0"><dict><key>WebMainResource</key><dict>${data(base64)}${s('WebResourceFrameName', '')}${s('WebResourceMIMEType', 'text/html')}`
    + `${s('WebResourceTextEncodingName', 'UTF-8')}${s('WebResourceURL', 'about:blank')}</dict><key>WebSubresources</key><array>`
    + pics.map((p) => `<dict>${data(p.base64)}${s('WebResourceMIMEType', p.mime)}${s('WebResourceURL', p.url)}</dict>`).join('')
    + '</array></dict></plist>';
}

/** XML → binary property list, the form macOS itself writes. */
export function binaryPlist(xml: string): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const p = execFile('/usr/bin/plutil', ['-convert', 'binary1', '-o', '-', '-'],
      { timeout: 15000, maxBuffer: 64 * 1024 * 1024, encoding: 'buffer' }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
    p.stdin?.end(xml);
  });
}
