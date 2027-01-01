// Asks what to do with links that only work on this Mac. Asked every time: no setting, nothing remembered (user's choice).
import { App, Modal, Setting } from 'obsidian';
import { countAppLinks, unlinkAppLinks } from './core/app-links.ts';

export type AppLinkChoice = 'keep' | 'text';

/** The user cancelled the question: stop without a file, a clipboard change or an error message. */
export class Cancelled extends Error {}

/** Called with the number of app links found. Resolves to the choice, or throws `Cancelled`. */
export type AskAppLinks = (count: number) => Promise<AppLinkChoice>;

/** One question per command run: a second call (e.g. the rich-text fallback) gets the same answer. `subject`: "This note has". */
export function appLinkQuestion(app: App, subject: string): AskAppLinks {
  let answer: Promise<AppLinkChoice> | undefined;
  return (count) => {
    if (!answer && !count) return Promise.resolve('keep');
    return (answer ??= new Promise((resolve, reject) => {
      new AppLinksModal(app, subject, count, (c) => (c ? resolve(c) : reject(new Cancelled('Cancelled')))).open();
    }));
  };
}

/** Asks if the rendered note has app links, and removes them from `host` if the user wants only the text. */
export async function handleAppLinks(host: Element, ask: AskAppLinks, extraCount = 0): Promise<AppLinkChoice> {
  const choice = await ask(Math.max(countAppLinks(host), extraCount));
  if (choice === 'text') unlinkAppLinks(host);
  return choice;
}

class AppLinksModal extends Modal {
  private choice: AppLinkChoice | null = null;
  private defaultButton?: HTMLElement;

  constructor(app: App, private subject: string, private count: number, private done: (c: AppLinkChoice | null) => void) { super(app); }

  /** Enter presses the focused button; `super.open` focuses the first one (Cancel). */
  open() {
    super.open();
    this.defaultButton?.focus();
  }

  onOpen() {
    this.titleEl.setText(`${this.subject} ${this.count} app link${this.count === 1 ? '' : 's'}`);
    this.contentEl.createEl('p', { text: 'Links such as hook:// or file:// only work on your Mac and can show folder names.' });
    const pick = (c: AppLinkChoice) => () => { this.choice = c; this.close(); };
    new Setting(this.contentEl)
      .addButton((b) => b.setButtonText('Cancel').onClick(() => this.close()))
      .addButton((b) => b.setButtonText('Keep links').onClick(pick('keep')))
      .addButton((b) => {
        b.setButtonText('Keep only the text').setCta().onClick(pick('text'));
        this.defaultButton = b.buttonEl;
      });
  }

  onClose() {
    this.contentEl.empty();
    this.done(this.choice);
  }
}
