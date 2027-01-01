// "Copy this note and embedded notes" and "Copy this note, embedded notes, and linked notes into a new vault".
import { App, Modal, Notice, Plugin, Setting, TFile, FileSystemAdapter } from 'obsidian';
import { promises as fs } from 'fs';
import * as path from 'path';
import { CollectedFile, EMBEDS_ONLY, collect, planCopy } from './core/collect.ts';
import { Resolver } from './core/links.ts';
import { Cancelled, appLinkQuestion } from './app-links-modal.ts';
import { countAppLinksMd, unlinkAppLinksMd } from './core/app-links.ts';
import { rewriteLinks } from './core/rewrite.ts';

const SUFFIX = ' (copy)';
/** .obsidian content copied into a new vault so it renders like this one. */
const CONFIG_FILES = ['app.json', 'appearance.json', 'core-plugins.json', 'types.json'];
const CONFIG_DIRS = ['snippets', 'themes'];
/**
 * Only plugins that change how notes render are copied (with their settings). Other plugins' data.json
 * can hold tokens or personal paths, which must not travel with a vault meant for sharing.
 */
export const RENDER_PLUGINS = [
  'callout-manager', 'callout-menu', 'list-callouts-improved', 'obsidian-list-callouts', 'fast-text-color',
  'dataview', 'obsidian-tasks-plugin', 'obsidian-style-settings', 'image-size', 'blockquote-levels',
];

function vaultBase(app: App): string {
  const a = app.vault.adapter;
  if (!(a instanceof FileSystemAdapter)) throw new Error('Desktop only');
  return a.getBasePath();
}

export function reader(app: App) {
  return {
    paths: app.vault.getFiles().map((f) => f.path),
    read: (p: string) => app.vault.cachedRead(app.vault.getAbstractFileByPath(p) as TFile),
  };
}

/** Native folder picker (Electron). Returns null when cancelled. */
async function pickFolder(title: string, defaultPath: string): Promise<string | null> {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { remote } = require('electron');
  const res = await remote.dialog.showOpenDialog({ title, defaultPath, properties: ['openDirectory', 'createDirectory'] });
  return res.canceled || !res.filePaths.length ? null : res.filePaths[0];
}

/**
 * Copies `files` flat into `destAbs` with link rewiring. Inside the vault the copies get " (copy)" so
 * names stay unique. `edit` changes a note's text before its links are rewired. Returns the number of files written.
 */
export async function copyFiles(app: App, files: CollectedFile[], destAbs: string, edit: (md: string) => string = (md) => md): Promise<number> {
  const base = vaultBase(app);
  const rel = path.relative(base, destAbs);
  const inVault = !rel.startsWith('..') && !path.isAbsolute(rel);
  const { items, renamed } = planCopy(files, destAbs, inVault ? SUFFIX : '');
  const resolver = new Resolver(app.vault.getFiles().map((f) => f.path));
  await fs.mkdir(destAbs, { recursive: true });
  for (const it of items) {
    try { await fs.access(it.to); throw new Error(`Already exists: ${it.to}`); } catch (e) { if ((e as Error).message.startsWith('Already')) throw e; }
  }
  for (const it of items) {
    if (it.isNote) {
      const text = await app.vault.cachedRead(app.vault.getAbstractFileByPath(it.from) as TFile);
      await fs.writeFile(it.to, rewriteLinks(edit(text), it.from, resolver, renamed));
    } else {
      await fs.copyFile(path.join(base, it.from), it.to);
    }
  }
  return items.length;
}

export async function copyConfig(app: App, destAbs: string) {
  const src = path.join(vaultBase(app), app.vault.configDir);
  const to = path.join(destAbs, '.obsidian');
  await fs.mkdir(to, { recursive: true });
  for (const f of CONFIG_FILES) await fs.copyFile(path.join(src, f), path.join(to, f)).catch(() => {});
  for (const d of CONFIG_DIRS) await fs.cp(path.join(src, d), path.join(to, d), { recursive: true }).catch(() => {});
  let enabled: string[] = [];
  try { enabled = JSON.parse(await fs.readFile(path.join(src, 'community-plugins.json'), 'utf8')); } catch { /* none */ }
  const keep = enabled.filter((id) => RENDER_PLUGINS.includes(id));
  for (const id of keep) {
    await fs.cp(path.join(src, 'plugins', id), path.join(to, 'plugins', id), {
      recursive: true,
      filter: (s) => !/\/(cache|backups?|\.git|node_modules)(\/|$)/.test(s),
    }).catch(() => {});
  }
  await fs.writeFile(path.join(to, 'community-plugins.json'), JSON.stringify(keep, null, 2));
}

export function registerCopyCommands(plugin: Plugin) {
  const app = plugin.app;
  const activeNote = () => {
    const f = app.workspace.getActiveFile();
    return f && f.extension === 'md' ? f : null;
  };

  plugin.addCommand({
    id: 'copy-with-embeds',
    name: 'Copy this note and embedded notes',
    icon: 'copy',
    checkCallback: (checking) => {
      const file = activeNote();
      if (!file) return false;
      if (!checking) void (async () => {
        try {
          const res = await collect(reader(app), file.path, EMBEDS_ONLY);
          const dir = await pickFolder(`Copy "${file.basename}" and ${res.files.length - 1} embedded file(s) to…`, vaultBase(app));
          if (!dir) return;
          const n = await copyFiles(app, res.files, dir);
          new Notice(`Copied ${n} file(s) to ${dir}` + (res.missing.length ? `\n${res.missing.length} unresolved link(s)` : ''), 8000);
        } catch (e) {
          console.error(e);
          new Notice(`Copy failed: ${(e as Error).message}`, 10000);
        }
      })();
      return true;
    },
  });

  plugin.addCommand({
    id: 'copy-to-new-vault',
    name: 'Copy this note, embedded notes, and linked notes into a new vault',
    icon: 'vault',
    checkCallback: (checking) => {
      const file = activeNote();
      if (!file) return false;
      if (!checking) new NewVaultModal(app, file).open();
      return true;
    },
  });
}

export class NewVaultModal extends Modal {
  private depth = 1;
  private files: CollectedFile[] = [];
  private unchecked = new Set<string>();
  private missing: { target: string; from: string }[] = [];
  private listEl!: HTMLElement;
  private summaryEl!: HTMLElement;
  private seq = 0;

  constructor(app: App, private file: TFile) { super(app); }

  onOpen() {
    const { contentEl } = this;
    this.titleEl.setText(`Copy "${this.file.basename}" into a new vault`);
    contentEl.addClass('otp-vault-modal');
    new Setting(contentEl)
      .setName('Link depth')
      .setDesc('How many hops of plain links to follow. Embedded notes and attachments are always included.')
      .addSlider((s) => s.setLimits(0, 5, 1).setValue(this.depth).setDynamicTooltip().onChange((v) => { this.depth = v; void this.refresh(); }));
    const bar = contentEl.createDiv({ cls: 'otp-bar' });
    this.summaryEl = bar.createSpan();
    const btns = bar.createDiv({ cls: 'otp-btns' });
    btns.createEl('button', { text: 'All' }).onclick = () => { this.unchecked.clear(); this.render(); };
    btns.createEl('button', { text: 'None' }).onclick = () => { this.files.forEach((f) => f.reason !== 'start' && this.unchecked.add(f.path)); this.render(); };
    this.listEl = contentEl.createDiv({ cls: 'otp-list' });
    new Setting(contentEl)
      .addButton((b) => b.setButtonText('Cancel').onClick(() => this.close()))
      .addButton((b) => b.setCta().setButtonText('Choose location and copy…').onClick(() => void this.copy()));
    void this.refresh();
  }

  private async refresh() {
    const seq = ++this.seq;
    this.summaryEl.setText('Collecting…');
    const res = await collect(reader(this.app), this.file.path, { linkDepth: this.depth, attachments: true });
    if (seq !== this.seq) return; // a newer refresh started
    this.files = res.files;
    this.missing = res.missing;
    this.render();
  }

  private render() {
    this.listEl.empty();
    let lastDepth = -1;
    for (const f of this.files) {
      if (f.depth !== lastDepth) {
        lastDepth = f.depth;
        this.listEl.createDiv({ cls: 'otp-group', text: f.depth === 0 ? 'Note and embedded files' : `Linked, depth ${f.depth}` });
      }
      const row = this.listEl.createEl('label', { cls: 'otp-row' });
      const cb = row.createEl('input', { type: 'checkbox' });
      cb.checked = !this.unchecked.has(f.path);
      cb.disabled = f.reason === 'start';
      cb.onchange = () => { if (cb.checked) this.unchecked.delete(f.path); else this.unchecked.add(f.path); this.updateSummary(); };
      row.createSpan({ cls: 'otp-path', text: f.path });
      row.createSpan({ cls: 'otp-reason', text: f.reason === 'start' ? 'this note' : f.reason === 'embed' ? 'embedded' : 'linked' });
    }
    if (this.missing.length) {
      this.listEl.createDiv({ cls: 'otp-group', text: `Unresolved links (${this.missing.length})` });
      for (const m of this.missing) this.listEl.createDiv({ cls: 'otp-row otp-missing', text: `${m.target} — in ${m.from}` });
    }
    this.updateSummary();
  }

  private selected() { return this.files.filter((f) => !this.unchecked.has(f.path)); }

  private updateSummary() {
    this.summaryEl.setText(`${this.selected().length} of ${this.files.length} files selected`);
  }

  /** Asks about app links in the selected notes; returns the edit for the copies. */
  private async appLinkEdit(files: CollectedFile[]): Promise<(md: string) => string> {
    let count = 0;
    for (const f of files) if (f.isNote) count += countAppLinksMd(await reader(this.app).read(f.path));
    const choice = await appLinkQuestion(this.app, files.filter((f) => f.isNote).length > 1 ? 'These notes have' : 'This note has')(count);
    return choice === 'text' ? unlinkAppLinksMd : (md) => md;
  }

  private async copy() {
    const files = this.selected();
    let edit: (md: string) => string;
    try { edit = await this.appLinkEdit(files); } catch (e) {
      if (!(e instanceof Cancelled)) new Notice(`Copy failed: ${(e as Error).message}`, 10000);
      return; // the dialog stays open
    }
    const parent = await pickFolder('Choose where to create the new vault', require('os').homedir() + '/Desktop');
    if (!parent) return;
    const dest = await uniqueDir(path.join(parent, `${this.file.basename.replace(/[/:]/g, '-')} vault`));
    try {
      if (dest.startsWith(vaultBase(this.app) + path.sep)) throw new Error('Choose a location outside this vault.');
      const n = await copyFiles(this.app, files, dest, edit);
      await copyConfig(this.app, dest);
      this.close();
      new Notice(`Created vault with ${n} file(s):\n${dest}\nOpen it with "Open folder as vault".`, 10000);
    } catch (e) {
      console.error(e);
      new Notice(`Copy failed: ${(e as Error).message}`, 10000);
    }
  }

  onClose() { this.contentEl.empty(); }
}

async function uniqueDir(p: string): Promise<string> {
  for (let n = 1; ; n++) {
    const c = n === 1 ? p : `${p} ${n}`;
    try { await fs.access(c); } catch { return c; }
  }
}
