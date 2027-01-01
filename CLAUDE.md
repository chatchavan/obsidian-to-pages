# obsidian-to-pages

Obsidian plugin (desktop, macOS) that converts a note, with its embedded notes, into one self-contained Apple Pages document, plus commands to copy a note with its embedded/linked notes. See `README.md` for usage.

## Layout
- `plugin/` — the plugin (TypeScript, esbuild). `npm test` (Node's test runner, type stripping), `npm run build` → `main.js` (git-ignored) and `dist/copy-bundle.mjs`.
  - `src/core/` — pure, shared with the CLI: `links.ts` (parse + resolve links like Obsidian), `collect.ts` (which files a note needs; flat copy plan), `rewrite.ts` (suffix names, rewire links in copies), `app-links.ts` (count and unlink `hook://` and other app links, in DOM and Markdown).
  - `src/convert/` — runs inside Obsidian: `render.ts` renders the note with `MarkdownRenderer` offscreen (as Reading view, so embeds, callouts, List Callouts, Dataview, Tasks are already resolved), `dom2ir.ts` walks that DOM into the IR (`ir.ts`).
  - `src/docx/` — pure: `writer.ts` IR → .docx (hand-written WordprocessingML + fflate), `styles.ts` styles.xml/numbering.xml from `template-styles.json`.
  - `src/pages-links.ts` — pure: app links in .pages files (Pages' .docx import drops them; `docs-dev/design.md`, "App links").
  - `src/pages.ts` — `open -b com.apple.Pages` the .docx, poll, AppleScript `save` as .pages.
  - `src/bridge/` — copy and paste with Mail, Notes, Pages (design: `docs-dev/apple-bridge.md`; spec: `~/local_git/_claude-knowledge/Obsidian and Apple apps format mapping.md`, change the spec first). `paste.ts` (pure: Apple HTML → Markdown, tested in Node with linkedom and `test/fixtures/clipboard/`), `rich-copy.ts` (Mail-shaped HTML + template-sized RTF via `textutil`), `local-media.ts` (reads pictures, keeps local paths off the clipboard), `web-archive.ts` (pictures as files for Mail), `pages-copy.ts` (docx → Pages → ⌘A ⌘C → close; needs Accessibility for Obsidian), `macos-clipboard.ts` (NSPasteboard through JXA; Electron's renderer clipboard is deprecated), `commands.ts` (commands, paste hook, settings tab).
  - `src/app-links-modal.ts` — the question about app links, asked on every run (`docs-dev/design.md`, "App links").
  - `src/copy-commands.ts` — the two copy commands and the new-vault modal.
  - `src/cli/copy-bundle.ts` — CLI for the recursive copy (`node plugin/src/cli/copy-bundle.ts <vault> <note> <dest> [--links N] …`).
- `scripts/extract-template-styles.py` — decodes a Pages template's `DocumentStylesheet.iwa` into `plugin/src/docx/template-styles.json`. Run via the Ω script's `--refresh-styles`.
- `Ω build obsidian-to-pages.command` — build, test, install into a vault (default `Tasker-mirror/`).
- `Ω release obsidian-to-pages.command [x.y.z]` — BRAT release on the GitHub repo `chatchavan/obsidian-to-pages`: bumps `plugin/manifest.json`, root `manifest.json` (copy for BRAT), `plugin/package.json`, `versions.json`; tests, builds, commits, tags, pushes, `gh release create` with main.js/manifest.json/styles.css. Only run it when the user asks to publish.
- `scripts/roundtrip-check.sh <vault> <note>` — note → docx → Pages → Word export → `pages2obsidian` → diff with the note. Run after changing the writer or the style map.
- `docs-dev/design.md` — decisions.
- `Tasker-mirror/` (git-ignored) — test copy of the user's vault; `Tasker-mirror.zip` is its backup. Never touch the real vault (`path/to/your/vault`).

## Testing in Obsidian
- The Obsidian CLI is enabled: `obsidian vault="Tasker-mirror" eval code="…"`. Always pass `vault="Tasker-mirror"`; the real vault is usually open too.
- After `npm run build`, copy `main.js` into `Tasker-mirror/.obsidian/plugins/obsidian-to-pages/` and reload with `app.plugins.disablePlugin/enablePlugin('obsidian-to-pages')`.
- Dev hook: `app.plugins.plugins['obsidian-to-pages'].api` has `ir(path)`, `docx(path)`, `convert(path, outDir)`, `copy(path, dest, depth, config)`, `vaultModal(path)`. Bridge: `paste(html)`, `richClip(md, path)` (no clipboard write), `copyRichText(md, path)`, `pagesClipboard(md, path)` (throws instead of falling back), `copyForPages(md, path)`.
- Replay a paste without the GUI: dispatch `new ClipboardEvent('paste', {clipboardData: dt, bubbles: true, cancelable: true})` on `leaf.view.editor.cm.contentDOM`. The `Test Vault` in `~/local_git/obsidian-playground` was also used for the bridge (it has `Paste tests/`).
- Check output visually: AppleScript `export document "<name>.pages" to POSIX file "….pdf" as PDF` and read the PDF. A saved document's name includes `.pages`.
- Test notes: `Tasker-mirror/obsidian-to-pages-test/Style test.md` (every element) and the reference `Reference note.pages`.

## Gotchas
- Pages can't nest tables: tables/callouts inside a callout are flattened (`flatTable`, `flatCallout`).
- Word `Normal` = Pages "Body"; never define a style named "Body". A character style named "Code" is dropped by Pages → "Inline code". Lists need numbering-type styles with `styleLink`/`numStyleLink`.
- Pages imports onto its stock stylesheet; only styles defined in styles.xml get the template's look.
- `- + text` (a list callout whose char is a list marker) parses as an empty item with a nested list, and List Callouts can't mark it up offscreen. `dom2ir.ts` (`wrappedItem`) recognises that shape when the note or an embed contains such a line (`render.ts`, `PLUS_LINE`), using the plugin's `+` colour/icon.
- The user's Tasks plugin has global filter `🔹`; tasks without it don't appear in queries.
- Query blocks (Dataview, Tasks) render late; `render.ts` waits for `[class*=block-language-]` to be non-empty.
- Pictures load asynchronously in `dom2ir.ts`: test a run's `isImage`, not `image`, before the conversion has finished.
- Node tests run TypeScript by type stripping: no parameter properties, use `import type` for type-only imports, JSON imports need `with { type: 'json' }`.
