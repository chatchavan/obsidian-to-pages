// Commands and the paste hook for moving text between Obsidian and Mail, Notes, Pages.
// Design: docs-dev/apple-bridge.md. Spec: _claude-knowledge "Obsidian and Apple apps format mapping".
import { App, Editor, MarkdownFileInfo, MarkdownView, Notice, Plugin, PluginSettingTab, Setting, TFile, htmlToMarkdown } from 'obsidian';
import { markdownToIr, withRendered } from '../convert/render.ts';
import { writeDocx } from '../docx/writer.ts';
import { appleHtmlToMarkdown, isAppleHtml } from './paste.ts';
import { htmlToRtf, stripFrontMatter, toAppleHtml, type RichClip } from './rich-copy.ts';
import { writeClipboard } from './macos-clipboard.ts';
import { Cancelled, appLinkQuestion, handleAppLinks, type AskAppLinks } from '../app-links-modal.ts';
import { countAppLinksMd, unlinkAppLinksMd } from '../core/app-links.ts';
import { AccessibilityError, docxToPagesClipboard } from './pages-copy.ts';

export interface BridgeSettings { applePaste: boolean }
export const DEFAULT_BRIDGE: BridgeSettings = { applePaste: true };

const OBSIDIAN_ID = 'md.obsidian';

/** The selection, or the whole note without front matter. */
function sourceMarkdown(editor: Editor): string {
  return editor.getSelection() || stripFrontMatter(editor.getValue());
}

export function pasteToMarkdown(html: string): string {
  return appleHtmlToMarkdown(html, { parse: (h) => new DOMParser().parseFromString(h, 'text/html'), inline: htmlToMarkdown });
}

export async function richClip(app: App, md: string, file: TFile, ask?: AskAppLinks): Promise<RichClip> {
  const html = await withRendered(app, md, file, async (host) => {
    // The Markdown source goes on the clipboard too; it can have links that aren't rendered (%% comments %%).
    if (ask && (await handleAppLinks(host, ask, countAppLinksMd(md))) === 'text') md = unlinkAppLinksMd(md);
    return toAppleHtml(host);
  });
  return { text: md, html: `<meta charset="utf-8">${html}`, rtf: await htmlToRtf(html) };
}

export async function copyRichText(app: App, md: string, file: TFile, ask?: AskAppLinks): Promise<void> {
  await writeClipboard(await richClip(app, md, file, ask));
}

/** Pages' own clipboard data (named styles); falls back to rich text and says why. */
export async function copyForPages(app: App, md: string, file: TFile, notice: Notice, ask?: AskAppLinks): Promise<'pages' | 'fallback'> {
  try {
    const docx = writeDocx(await markdownToIr(app, md, file, '', ask));
    await docxToPagesClipboard(docx, OBSIDIAN_ID, (m) => notice.setMessage(m));
    return 'pages';
  } catch (e) {
    if (e instanceof Cancelled) throw e;
    console.error('apple-bridge: copy for Pages', (e as Error).message);
    await copyRichText(app, md, file, ask);
    const why = e instanceof AccessibilityError
      ? 'Obsidian may not press keys in Pages. Allow it in System Settings › Privacy & Security › Accessibility.'
      : (e as Error).message;
    new Notice(`Copied as rich text instead (no Pages styles).\n${why}`, 12000);
    return 'fallback';
  }
}

export function registerBridge(plugin: Plugin, settings: () => BridgeSettings): void {
  const { app } = plugin;
  const question = (editor: Editor) => appLinkQuestion(app, editor.getSelection() ? 'This selection has' : 'This note has');

  plugin.registerEvent(app.workspace.on('editor-paste', (evt: ClipboardEvent, editor: Editor) => {
    if (!settings().applePaste || evt.defaultPrevented || !evt.clipboardData) return;
    const html = evt.clipboardData.getData('text/html');
    if (!html || !isAppleHtml(html)) return;
    evt.preventDefault();
    editor.replaceSelection(pasteToMarkdown(html));
  }));

  plugin.addCommand({
    id: 'copy-rich-text',
    name: 'Copy as rich text (Mail, Notes)',
    icon: 'clipboard-copy',
    editorCallback: async (editor: Editor, view: MarkdownView | MarkdownFileInfo) => {
      if (!view.file) return;
      try {
        await copyRichText(app, sourceMarkdown(editor), view.file, question(editor));
        new Notice(editor.getSelection() ? 'Copied selection as rich text' : 'Copied note as rich text');
      } catch (e) {
        if (e instanceof Cancelled) return;
        console.error('apple-bridge: copy rich text', e);
        new Notice(`Copy failed: ${(e as Error).message}`, 10000);
      }
    },
  });

  plugin.addCommand({
    id: 'copy-for-pages',
    name: 'Copy for Apple Pages (with styles)',
    icon: 'clipboard-copy',
    editorCallback: async (editor: Editor, view: MarkdownView | MarkdownFileInfo) => {
      if (!view.file) return;
      const notice = new Notice('Copying for Pages…', 0);
      try {
        if ((await copyForPages(app, sourceMarkdown(editor), view.file, notice, question(editor))) === 'pages')
          new Notice('Copied for Pages. Paste into a document made from your template.');
      } catch (e) {
        if (e instanceof Cancelled) return;
        new Notice(`Copy failed: ${(e as Error).message}`, 10000);
      } finally {
        notice.hide();
      }
    },
  });
}

export class BridgeSettingTab extends PluginSettingTab {
  private get: () => BridgeSettings;
  private save: (s: BridgeSettings) => Promise<void>;

  constructor(app: App, plugin: Plugin, get: () => BridgeSettings, save: (s: BridgeSettings) => Promise<void>) {
    super(app, plugin);
    this.get = get;
    this.save = save;
  }

  display(): void {
    this.containerEl.empty();
    new Setting(this.containerEl)
      .setName('Clean up pastes from Mail, Notes and Pages')
      .setDesc('Keep their line breaks, bullets and headings instead of turning every line into a paragraph. ⌘⇧V still pastes plain text.')
      .addToggle((t) => t.setValue(this.get().applePaste).onChange(async (v) => this.save({ ...this.get(), applePaste: v })));
  }
}
