// Renders a note with Obsidian's own Markdown renderer (as in Reading view) into an offscreen
// element and converts it to the IR.
import { App, Component, MarkdownRenderer, TFile, getIcon } from 'obsidian';
import { DomToIr, MarkerCallout } from './dom2ir.ts';
import { EMBEDS_ONLY, collect } from '../core/collect.ts';
import { parseRgb } from './ir.ts';
import { handleAppLinks, type AskAppLinks } from '../app-links-modal.ts';

/** Source line "- + text" (also "* + ", "1. + "): a list callout whose character is a list marker. */
const PLUS_LINE = /^[ \t>]*(?:[-*]|\d+[.)])[ \t]+\+[ \t]+\S/m;

/** The "+" list callout from List Callouts (Improved) settings, if the note or its embeds use one. */
async function markerCallout(app: App, file: TFile): Promise<MarkerCallout | undefined> {
  const plugins = (app as any).plugins?.plugins ?? {};
  // Both list-callout plugins keep the callout array directly in `settings` (older versions: settings.callouts).
  const pick = (p: any) => (Array.isArray(p?.settings) ? p.settings : p?.settings?.callouts);
  const settings: { char: string; color: string; icon?: string }[] | undefined =
    pick(plugins['list-callouts-improved']) ?? pick(plugins['obsidian-list-callouts']);
  const def = Array.isArray(settings) ? settings.find((c) => c.char === '+') : undefined;
  if (!def) return undefined;
  const res = await collect({
    paths: app.vault.getFiles().map((f) => f.path),
    read: (p) => app.vault.cachedRead(app.vault.getAbstractFileByPath(p) as TFile),
  }, file.path, EMBEDS_ONLY);
  let used = false;
  for (const f of res.files) {
    if (f.isNote && PLUS_LINE.test(await app.vault.cachedRead(app.vault.getAbstractFileByPath(f.path) as TFile))) { used = true; break; }
  }
  if (!used) return undefined;
  const rgb = parseRgb(def.color) ?? [0, 200, 83];
  const svg = def.icon ? getIcon(def.icon) ?? getIcon(def.icon.replace(/^lucide-/, '')) ?? undefined : undefined;
  return { char: '+', rgb, svg: svg ?? undefined };
}
import { Doc } from './ir.ts';

/** Waits until the DOM under `el` has not changed for `quietMs` (embeds, Dataview and Tasks render async). */
function settle(el: HTMLElement, quietMs = 600, maxMs = 15000): Promise<void> {
  return new Promise((resolve) => {
    let timer = window.setTimeout(done, quietMs);
    const hard = window.setTimeout(done, maxMs);
    const obs = new MutationObserver(() => { window.clearTimeout(timer); timer = window.setTimeout(done, quietMs); });
    obs.observe(el, { childList: true, subtree: true, attributes: true, characterData: true });
    function done() { obs.disconnect(); window.clearTimeout(timer); window.clearTimeout(hard); resolve(); }
  });
}

export async function noteToIr(app: App, file: TFile, ask?: AskAppLinks): Promise<Doc> {
  return markdownToIr(app, await app.vault.cachedRead(file), file, file.basename, ask);
}

/**
 * Renders `md` as if it were in `file` (links, embeds resolve from there). An empty title writes no Title paragraph.
 * `ask`: what to do with app links (hook://, …); without it they are kept.
 */
export async function markdownToIr(app: App, md: string, file: TFile, title: string, ask?: AskAppLinks): Promise<Doc> {
  const marker = await markerCallout(app, file);
  return withRendered(app, md, file, async (host) => {
    if (ask) await handleAppLinks(host, ask);
    return new DomToIr(host, marker).convert(title);
  });
}

/**
 * Renders `md` offscreen as Reading view, waits for embeds and query blocks, expands collapsed callouts,
 * and calls `fn` with the rendered element before it is removed.
 */
export async function withRendered<T>(app: App, md: string, file: TFile, fn: (host: HTMLElement) => T | Promise<T>): Promise<T> {
  const host = document.body.createDiv({ cls: 'markdown-preview-view markdown-rendered obsidian-to-pages-render' });
  // Attached (for computed styles and lazy embeds) but off screen.
  host.style.cssText = 'position:fixed;left:-20000px;top:0;width:800px;';
  const comp = new Component();
  comp.load();
  try {
    await MarkdownRenderer.render(app, md, host, file.path, comp);
    await settle(host);
    // Query plugins (Tasks, Dataview) may start rendering late; wait until their blocks have content.
    for (let t = 0; t < 50 && host.querySelector('[class*="block-language-"]:empty'); t++) {
      await new Promise((r) => window.setTimeout(r, 100));
    }
    await settle(host, 300);
    // Expand collapsed callouts so their content is rendered/present.
    host.querySelectorAll('.callout.is-collapsed').forEach((c) => c.classList.remove('is-collapsed'));
    return await fn(host);
  } finally {
    comp.unload();
    host.remove();
  }
}
