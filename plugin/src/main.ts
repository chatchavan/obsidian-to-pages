import { Component, MarkdownRenderer, Notice, Plugin, TFile } from 'obsidian';
import * as os from 'os';
import * as path from 'path';
import { noteToIr } from './convert/render.ts';
import { writeDocx } from './docx/writer.ts';
import { docxToPages, safeName, uniquePath } from './pages.ts';
import { NewVaultModal, copyConfig, copyFiles, reader, registerCopyCommands } from './copy-commands.ts';
import { Cancelled, appLinkQuestion } from './app-links-modal.ts';
import { collect } from './core/collect.ts';
import { docxToPagesClipboard } from './bridge/pages-copy.ts';
import { markdownToIr } from './convert/render.ts';
import { BridgeSettingTab, DEFAULT_BRIDGE, copyForPages, copyRichText, pasteToMarkdown, registerBridge, withAppLinks, richClip } from './bridge/commands.ts';
import type { BridgeSettings } from './bridge/commands.ts';

export default class ObsidianToPages extends Plugin {
  settings: BridgeSettings = { ...DEFAULT_BRIDGE };

  async onload() {
    this.settings = { ...DEFAULT_BRIDGE, ...((await this.loadData()) ?? {}) };
    this.addCommand({
      id: 'convert-to-pages',
      name: 'Convert this file to Apple Pages',
      icon: 'file-output',
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== 'md') return false;
        if (!checking) void this.convert(file);
        return true;
      },
    });
    registerCopyCommands(this);
    registerBridge(this, () => this.settings);
    this.addSettingTab(new BridgeSettingTab(this.app, this, () => this.settings, async (v) => { this.settings = v; await this.saveData(v); }));

    // Development hook: app.plugins.plugins['obsidian-to-pages'].api
    (this as any).api = {
      MarkdownRenderer, Component, plugin: this,
      ir: (p: string) => noteToIr(this.app, this.app.vault.getAbstractFileByPath(p) as TFile),
      docx: async (p: string) => writeDocx(await noteToIr(this.app, this.app.vault.getAbstractFileByPath(p) as TFile)),
      copy: async (p: string, dest: string, linkDepth: number, config = false) => {
        const res = await collect(reader(this.app), p, { linkDepth, attachments: true });
        const n = await copyFiles(this.app, res.files, dest);
        if (config) await copyConfig(this.app, dest);
        return n;
      },
      vaultModal: (p: string) => new NewVaultModal(this.app, this.app.vault.getAbstractFileByPath(p) as TFile).open(),
      convert: (p: string, outDir?: string) => this.convert(this.app.vault.getAbstractFileByPath(p) as TFile, outDir),
      // Apple bridge: paste conversion, rich-text clip (no clipboard write), copy commands on a note's text.
      paste: (html: string) => pasteToMarkdown(html),
      pagesClipboard: async (md: string, p: string) => withAppLinks(await markdownToIr(this.app, md, this.app.vault.getAbstractFileByPath(p) as TFile, ''), (docx, links) => docxToPagesClipboard(docx, 'md.obsidian', links)),
      richClip: (md: string, p: string) => richClip(this.app, md, this.app.vault.getAbstractFileByPath(p) as TFile),
      copyRichText: (md: string, p: string) => copyRichText(this.app, md, this.app.vault.getAbstractFileByPath(p) as TFile),
      copyForPages: (md: string, p: string) => copyForPages(this.app, md, this.app.vault.getAbstractFileByPath(p) as TFile, new Notice('Copying for Pages…', 3000)),
    };
  }

  /** Renders the note, writes a .docx, and has Pages save it as .pages on the Desktop. Returns the .pages path. */
  async convert(file: TFile, outDir = path.join(os.homedir(), 'Desktop')): Promise<string | null> {
    const notice = new Notice(`Converting "${file.basename}" to Pages…`, 0);
    try {
      const doc = await noteToIr(this.app, file, appLinkQuestion(this.app, 'This note has'));
      notice.setMessage('Writing document…');
      const out = await uniquePath(outDir, safeName(file.basename), '.pages');
      const note = await withAppLinks(doc, (docx, links) => docxToPages(docx, out, links, (m) => notice.setMessage(m)));
      notice.hide();
      new Notice(`Saved ${out.replace(os.homedir(), '~')}${note && `\n${note}`}`, note ? 12000 : 6000);
      return out;
    } catch (e) {
      notice.hide();
      if (e instanceof Cancelled) return null;
      console.error('obsidian-to-pages', e);
      new Notice(`Conversion failed: ${(e as Error).message}`, 20000);
      return null;
    }
  }
}
