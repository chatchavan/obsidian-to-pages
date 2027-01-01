# Design decisions (2026-11-28)

## Conversion pipeline
Obsidian renders the note (`MarkdownRenderer`, offscreen, as Reading view) → DOM walk → IR → hand-written .docx → Pages opens it (`open -b`) → AppleScript `save` as .pages on the Desktop, left open.

- **Why render instead of parsing Markdown:** embeds, callouts, List Callouts, Fast Text Color, Dataview and Tasks are already resolved by Obsidian and its plugins, so the output matches what the user sees.
- **Why .docx:** Pages' AppleScript can't set paragraph styles, lists or links, and Pages imports only .docx/RTF/text. Writing .pages (IWA protobuf) directly was rejected as fragile.
- **Why hand-written WordprocessingML:** the `docx` npm library adds its own styles and plain numbering, which Pages shows as extra styles and "Imported Style 1" lists.
- **Template:** Pages imports onto its stock stylesheet, so the template's style attributes are baked into styles.xml from `template-styles.json` (decoded from the template's `DocumentStylesheet.iwa`). Refresh with the Ω script `--refresh-styles`.

## Mapping choices (agreed with the user)
- Horizontal rule → line only. Tasks → literal `[✓]`/`[  ]`. Internal links → link style without a link. Callout icons → Lucide SVG rasterised to a 64 px PNG shown at 11 pt, in the callout colour. Collapsed callouts expanded; `no-title`/`no-icon` honoured. Properties dropped. H5/H6 → bold body.
- Consecutive plain paragraphs get an empty paragraph between them, as in the user's hand-made reference.
- Callout fill = callout colour at 10 % over white (Obsidian's look); list-callout line = 15 %.
- Pages can't nest tables: inside a callout, tables become tab-separated lines and callouts become tinted paragraphs with a coloured left bar.

- A paragraph that holds only an image was dropped until 2027-01-01: the check for an empty paragraph ran before the picture had loaded. Image runs are now marked at once (`isImage` in `ir.ts`). SVG images can't be read by `createImageBitmap` and appear as `[image: name.svg]`.

## Copying
- One collector for everything: embeds followed without limit (they are part of the note), plain links to depth N. Conversion and "Copy this note and embedded notes" use depth 0.
- Copies are flat. Inside the vault every copied file gets ` (copy)` (clashes: ` 2`, …) and links in the copies are rewritten to the copies; plain wikilinks keep their old display text as alias. Markdown links to files that weren't copied become vault-absolute paths.
- The new vault gets appearance, snippets, themes and an allowlist of rendering plugins only (`RENDER_PLUGINS`), because other plugins' `data.json` can hold tokens.

## App links (2027-01-01)
`hook://` links carry the last two parent folders in base64 (`p=`), and no app link works on someone else's computer. Before this change they all survived: in the Pages document, and in the HTML, RTF and plain-text parts of the rich copy.

- **Ask every time** (`src/app-links-modal.ts`), only if there is at least one link. No setting and no remembered answer (user's choice). One question per command run: the rich-text fallback of "Copy for Apple Pages" reuses the answer.
- Covers `hook:`, `obsidian:`, `message:`, `kmtrigger:` and `file:`. Choices: keep links, or keep only the text (default, Enter). Rejected: a third choice that removes links with their text (user wanted two).
- Asked by the Pages conversion, both Apple copy commands and the new vault (meant for sharing). Not by "Copy this note and embedded notes", which is often used inside the vault, nor by the CLI or the dev `api` functions `ir`, `docx`, `richClip` and `copyRichText`.
- Icon-only link text (no letter or digit) is removed, and so is a line or list item left empty. Written-out addresses count as links, because they show the same information. Code is left alone; image paths in the rich copy are always cleaned (`apple-bridge.md`, "Images in the rich copy"), in the new vault they stay.
- `src/core/app-links.ts` does it twice: on the rendered DOM (so embeds and query results are included) and on Markdown (the plain-text part of the rich copy, and the new vault, with properties and `%%` comments).
- **Keeping them in Pages** (`src/pages-links.ts`): Pages' .docx import drops `hook://` links, but a .pages file can hold them. So the .docx gets a made-up `https://obsidian-to-pages.invalid/…` address per app link, and after Pages has saved, the plugin closes the document, puts the original addresses into the file and opens it again. Every made-up address must be found, and none may remain; otherwise the file is removed and written again with plain text, and a notice says so. Only documents with app links take this route.
  - Placeholders of the same length as the original (no length fields to change) were rejected: short links leave no room for a unique address.
  - `file://` links become plain text, with a notice: Pages has `file` on its list of invalid link schemes.
  - "Copy for Apple Pages" copies from such a .pages file in the temporary folder. The links survive the paste into another document (verified 2027-01-01, Pages 16).
- The question comes before Pages opens, the folder picker and any clipboard write, so cancelling leaves nothing behind.

## When Pages doesn't answer (2027-01-01)
`openInPages` used to hide every AppleScript error for 60 s or longer. Now `waitForDocument` keeps trying while Pages starts, but stops after 10 s of -1708/-1728 (Pages no longer handles documents until it is restarted) and at once on -1743 (no Automation permission), and the notice says what to do. The plugin never quits Pages itself.

## Headings
- The template's Heading 3 is 7 pt grey and it has no Heading 4, so H3/H4 map to added bold 11 pt styles "Heading 3 Bold" (14 pt before) and "Heading 4" (10 pt before); the template's Heading 3 is left untouched (user's choice). Mapping: `DEFAULT_MAP` in `plugin/src/docx/styles.ts`.
