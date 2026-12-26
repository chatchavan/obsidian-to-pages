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

## Copying
- One collector for everything: embeds followed without limit (they are part of the note), plain links to depth N. Conversion and "Copy this note and embedded notes" use depth 0.
- Copies are flat. Inside the vault every copied file gets ` (copy)` (clashes: ` 2`, …) and links in the copies are rewritten to the copies; plain wikilinks keep their old display text as alias. Markdown links to files that weren't copied become vault-absolute paths.
- The new vault gets appearance, snippets, themes and an allowlist of rendering plugins only (`RENDER_PLUGINS`), because other plugins' `data.json` can hold tokens.

## Headings
- The template's Heading 3 is 7 pt grey and it has no Heading 4, so H3/H4 map to added bold 11 pt styles "Heading 3 Bold" (14 pt before) and "Heading 4" (10 pt before); the template's Heading 3 is left untouched (user's choice). Mapping: `DEFAULT_MAP` in `plugin/src/docx/styles.ts`.
