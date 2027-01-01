// Keeps local file paths off the clipboard. Obsidian shows a vault image as app://<id>/Users/<user>/…/image.png,
// which works nowhere else and tells the reader the user name and folders. Pictures are first put into the HTML as
// data: URIs (web-archive.ts turns them into files); what can't be included is left out and counted. Web images (http, https) stay as they are.
import { CODE, removeWithLine } from '../core/app-links.ts';

const LOCAL = /^\s*(?:(?:app|capacitor|file|blob):|[/~\\]|[a-z]:\\)/i;
const WEB = /^\s*https?:/i;
const PORTABLE = /^\s*(?:https?:|data:image\/(?:png|jpeg|gif);base64,)/i;
const MEDIA = 'video, audio, iframe, embed, object, canvas, .pdf-embed';

/** What was left out of a copy. */
export interface LeftOut { images: number; media: number }

export function leftOutText({ images, media }: LeftOut): string {
  const n = images + media;
  if (!n) return '';
  return `${n} ${media ? 'image or media file' : 'image'}${n === 1 ? '' : 's'} not copied`.replace('image or media files', 'images or media files');
}

/** Last part of a path or URL, decoded, without "?…". */
export function fileName(src: string): string {
  const name = src.trim().replace(/[?#].*$/, '').split(/[/\\]/).pop() ?? '';
  try { return decodeURIComponent(name); } catch { return name; }
}

/** Text that stands for an image: its alt text, or its file name; never its path. */
export function imageLabel(img: Element): string {
  const alt = (img.getAttribute('alt') ?? '').trim();
  const src = img.getAttribute('src') ?? '';
  return alt ? (LOCAL.test(alt) || /\.[a-z0-9]{2,5}$/i.test(alt) ? fileName(alt) : alt) : /^data:/i.test(src) ? '' : fileName(src);
}

/** Removes images and media that can't travel, and links to local paths (their text stays). Pure. */
export function dropLocalMedia(root: Element): LeftOut {
  const out: LeftOut = { images: 0, media: 0 };
  for (const e of Array.from(root.querySelectorAll(MEDIA))) {
    if (!root.contains(e)) continue; // inside one already removed
    out.media++;
    removeWithLine(e, root);
  }
  for (const img of Array.from(root.querySelectorAll('img'))) {
    if (PORTABLE.test(img.getAttribute('src') ?? '')) continue;
    out.images++;
    removeWithLine(img, root);
  }
  // file:// links are the user's own links: the app-link question decides about them.
  for (const a of Array.from(root.querySelectorAll('a[href]'))) {
    const href = a.getAttribute('href') ?? '';
    if (LOCAL.test(href) && !/^\s*file:/i.test(href)) a.replaceWith(...Array.from(a.childNodes));
  }
  return out;
}

/** Local image paths in Markdown source → the bare file name. Code is left alone. */
export function localImagesMd(md: string): string {
  const scrub = (target: string) => (LOCAL.test(target) ? fileName(target).replace(/[\s()<>]/g, encodeURIComponent) : target);
  // Labels of ![text][label] and ![label]: their definitions hold the path.
  const labels = new Set([...md.matchAll(/!\[([^\]\n]*)\](?:\[([^\]\n]*)\])?/g)].map((m) => (m[2] || m[1]).toLowerCase()));
  const re = new RegExp([
    CODE, // groups 1, 2
    '!\\[([^\\]\\n]*)\\]\\(\\s*(?:<([^>\\n]*)>|((?:\\\\.|\\([^()\\n]*\\)|[^()\\s\\\\])+))', // 3 alt, 4 or 5 target
    '!\\[\\[([^\\]\\n]+)\\]\\]', // 6
    '(<(?:img|video|audio|source|iframe|embed|object)\\b[^>]*>)', // 7
    '^( {0,3}\\[([^\\]\\n]+)\\]:[ \\t]*)(?:<([^>\\n]*)>|(\\S+))', // 8 start, 9 label, 10 or 11 target
  ].join('|'), 'gim');
  return md.replace(re, (all: string, ...g: (string | undefined)[]) => {
    const [fence, tick, alt, angle, bare, wiki, tag, start, label, defAngle, defBare] = g;
    if (fence || tick) return all;
    if (tag) {
      return tag.replace(/(=\s*)("([^"]*)"|'([^']*)'|[^\s>"']+)/g, (a: string, eq: string, raw: string, d?: string, s?: string) => {
        const v = d ?? s ?? raw;
        return v.split(',').some((x) => LOCAL.test(x)) ? `${eq}"${v.split(',').map(scrub).join(', ')}"` : a;
      });
    }
    if (wiki !== undefined) return LOCAL.test(wiki) && !wiki.startsWith('/') ? `![[${fileName(wiki)}]]` : all;
    if (start !== undefined) {
      const t = defAngle ?? defBare ?? '';
      return labels.has(label!.toLowerCase()) && LOCAL.test(t) ? start + scrub(t) : all;
    }
    const target = angle ?? bare ?? '';
    const newAlt = LOCAL.test(alt!) ? fileName(alt!) : alt;
    return LOCAL.test(target) || newAlt !== alt ? `![${newAlt}](${LOCAL.test(target) ? scrub(target) : angle !== undefined ? `<${angle}>` : bare}` : all;
  });
}

// ---------- in Obsidian only (fetch, canvas) ----------

/** Images up to this size go in unchanged; larger ones are scaled down to MAX_SIDE and re-encoded. */
const KEEP_BYTES = 1024 * 1024;
const MAX_SIDE = 1600;
/** All pictures of one copy together; the rest is left out. */
const MAX_TOTAL = 20 * 1024 * 1024;

/** Replaces the source of local images by the picture itself. Images that fail keep their path: call `dropLocalMedia` next. */
export async function inlineImages(root: Element): Promise<void> {
  const done = new Map<string, string | null>();
  let total = 0;
  for (const img of Array.from(root.querySelectorAll('img'))) {
    if (WEB.test(img.getAttribute('src') ?? '')) continue;
    const src = img.src;
    if (!done.has(src)) {
      done.set(src, await dataUri(src).catch((e) => {
        console.warn('apple-bridge: image not copied', (e as Error).message);
        return null;
      }));
    }
    const uri = done.get(src);
    if (!uri || total + uri.length > MAX_TOTAL) continue;
    total += uri.length;
    img.setAttribute('alt', imageLabel(img));
    img.setAttribute('src', uri);
  }
}

async function dataUri(src: string): Promise<string> {
  const res = await fetch(src);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  try {
    const pic = new Image();
    pic.src = url;
    await pic.decode(); // fails for a damaged picture
    // Only formats that mail programs show.
    if (/^image\/(png|jpeg|gif)$/.test(blob.type) && blob.size <= KEEP_BYTES) return await readDataUrl(blob);
    const scale = Math.min(1, MAX_SIDE / Math.max(pic.naturalWidth, pic.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(pic.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(pic.naturalHeight * scale));
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(pic, 0, 0, canvas.width, canvas.height);
    const png = canvas.toDataURL('image/png');
    if (png.length <= (KEEP_BYTES * 4) / 3) return png;
    // JPEG has no transparency: put white behind the picture.
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function readDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error ?? new Error('unreadable'));
    r.readAsDataURL(blob);
  });
}
