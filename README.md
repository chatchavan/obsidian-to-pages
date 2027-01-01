# Obsidian to Pages

An Obsidian plugin (macOS desktop) that turns a note into one self-contained Apple Pages document, styled with your Pages default template. Embedded notes are included in place, callouts become tinted boxes with their icon, and links keep their look.

## Commands

| Command | What it does |
|---|---|
| **Convert this file to Apple Pages** | Saves `~/Desktop/<note>.pages` (never overwrites: `<note> 2.pages`, …) and opens it in Pages. |
| **Copy as rich text (Mail, Notes)** | Copies the selection (or the note) so Mail and Notes keep line breaks, lists, headings and links. Pictures are meant for Mail; Notes and Pages get the text without them. Pages gets the same text with the template's fonts and sizes, but no named styles. |
| **Copy for Apple Pages (with styles)** | Copies the selection (or the note) through Pages itself, so pasting into a document made from your template gives real Heading / Heading 2 / Bullet styles. Pages comes to the front for about 4 s. Needs Accessibility for Obsidian (System Settings › Privacy & Security › Accessibility); without it, it copies rich text instead. |
| *(paste)* | Pasting from Mail, Notes or Pages keeps their line breaks, bullets and headings instead of a blank line after every line. Turn off in the plugin's settings; ⌘⇧V still pastes plain text. |
| **Copy this note and embedded notes** | Asks for a folder and copies the note plus everything it embeds (recursively), flat into that folder. Inside the vault, copies get a ` (copy)` suffix; links in the copies point to the copies. |
| **Copy this note, embedded notes, and linked notes into a new vault** | A dialog with a link-depth slider and a checklist of the files. Creates `<note> vault/` in a folder you choose, with the vault's appearance, CSS snippets and rendering plugins (callouts, list callouts, Fast Text Color, Dataview, Tasks, …) so it looks the same. Other plugins are left out because their settings may contain tokens. |

## Links that only work on your Mac

`hook://` (Hookmark), `obsidian://`, `message://`, `kmtrigger://` and `file://` links don't work for other people and can show folder names. If the text you convert or copy has any, embedded notes included, the plugin says how many and asks each time:

- **Keep only the text** (Enter): the links become plain text. Links that are only an icon (📄) and written-out addresses are removed, with their line if nothing else is on it.
- **Keep links**: as in the note. Pages doesn't allow `file://` links, so there they become plain text and a notice says so. For the other app links, Pages closes and reopens the new document once.
- **Cancel** (Esc): no file, clipboard unchanged.

"Copy this note and embedded notes" doesn't ask and keeps the links. Addresses inside code are never changed.

Paths of images never reach the clipboard. "Copy as rich text" puts the picture itself into the copy, and apps that can't use it get `[image: name]`; pictures over 1 MB are scaled down to at most 1600 pixels. What can't be included (damaged or very many pictures, video, audio, PDFs) is left out, and a notice says how many. Web images stay linked.

## How notes map to Pages

| Obsidian | Pages |
|---|---|
| Note name | Title |
| H1 / H2 | Heading / Heading 2 |
| H3 / H4 | added bold styles "Heading 3 Bold" / "Heading 4" (11 pt; the template's own Heading 3 is 7 pt grey and it has no Heading 4) |
| H5, H6 | bold body text |
| Bullets, numbered lists | Bullet / Numbered list styles |
| Tasks | `[✓]`, `[  ]`, `[/]` … as text in a bullet |
| List callouts (`- ! text`, also `- + text`) | coloured marker or icon, tinted line |
| Callouts | one-cell table, tinted fill, Lucide icon, bold coloured title; collapsed callouts are expanded; `no-title`/`no-icon` honoured |
| Internal links | link style, not clickable; external links are real links |
| Embeds `![[…]]` | content inline, without the file name |
| Highlight, Fast Text Color, inline code | background / text colour / Inline code style |
| Tables, code blocks, footnotes, images, blockquotes, horizontal rules | tables, grey Menlo block, Pages footnotes, inline images, indented italic with a bar, a line |
| Dataview and Tasks queries | their rendered results |
| Properties (front matter) | dropped |

## Install

The plugin is not in the community list. Install it with [BRAT](https://github.com/TfTHacker/obsidian42-brat):

1. In BRAT's settings, choose **Add beta plugin** and enter `chatchavan/obsidian-to-pages`.
2. Enable **Obsidian to Pages** under Community plugins.

### Publishing a new version

Commit your changes, then double-click `Ω release obsidian-to-pages.command` (bumps the patch version) or run it with a version:

```bash
"./Ω release obsidian-to-pages.command" 0.2.0
```

It runs the tests, builds, tags, pushes and creates the GitHub release with `main.js`, `manifest.json` and `styles.css` (what BRAT downloads). The tag equals the `manifest.json` version; releases are not marked pre-release.

## Build for local testing

Double-click `Ω build obsidian-to-pages.command`. It builds, runs the tests and installs the plugin into `Tasker-mirror/`. For another vault:

```bash
"./Ω build obsidian-to-pages.command" "/path/to/vault"
```

Then enable "Obsidian to Pages" in Settings → Community plugins (or toggle it to reload). The first conversion asks for permission to control Pages.

### When you change your Pages default template

The plugin carries the template's styles in `plugin/src/docx/template-styles.json`. Re-extract them from a template file (File → Save as Template, or the template's `.template` file) and rebuild:

```bash
"./Ω build obsidian-to-pages.command" Tasker-mirror --refresh-styles "/path/to/Blank.template"
```

Needs `uv` (for the Python extractor).

## Copy from the command line

The recursive copy also runs without Obsidian:

```bash
node plugin/src/cli/copy-bundle.ts <vault> "<note path in vault>" <dest folder> [--links N] [--no-attachments] [--suffix " (copy)"] [--obsidian-config] [--dry-run]
```

`--links 0` = embeds only (what the conversion uses). A destination inside the vault gets ` (copy)` names by default.

## Requirements

macOS with Pages, Obsidian 1.5+ desktop, Node 22+ for building.

## License

MIT, see [LICENSE](LICENSE).
