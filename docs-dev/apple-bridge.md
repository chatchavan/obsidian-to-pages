# Apple bridge: copy and paste between Obsidian and Pages, Notes, Mail (2026-11-29)

The plugin grows from "convert a note to Pages" into the one place for moving text between Obsidian and the Apple apps (working name "obsidian-apple-bridge"). The style mapping and the verified clipboard facts are the shared spec in the knowledge base: `~/local_git/_claude-knowledge/Obsidian and Apple apps format mapping.md`. Change the spec first, then the code. The research behind it (test variants, dumps): `~/local_git/obsidian-playground/docs-dev/apple-paste-formats.md`.

## Scope
| Feature | Command / trigger | Status |
|---|---|---|
| Note → .pages | "Convert this file to Apple Pages" | existing |
| Paste from Mail, Notes, Pages | ⌘V in the editor (setting, default on) | done; replayed dumps verified, real ⌘V not yet |
| Copy for Mail and Notes | "Copy as rich text (Mail, Notes)" | done; output = verified variant 5 |
| Copy for Pages with named styles | "Copy for Apple Pages (with styles)" | done; clipboard gets Pages native data in ~4 s; pictures and app links verified after a real paste (2027-01-01) |

Out of scope: the importers `pages2obsidian` and `an2obsidian` stay separate projects (different language and trigger; migrations that will end). They share the spec, not code.

## Decisions
- **Stay an Obsidian plugin.** Fixing a paste needs the editor's paste event, and copying out needs the selection and Obsidian's renderer. A separate app would have to fake keystrokes and wouldn't know the vault.
- **Plugin id stays `obsidian-to-pages` for now.** Renaming the id moves the settings folder and the BRAT entry, and renaming the GitHub repo is outward-facing. Do that as its own step when the user agrees.
- **Paste in** (`src/bridge/paste.ts`): only when the HTML looks like Apple's (Mail WebKit markers, or `Cocoa HTML Writer` for RTF-only clipboards); everything else goes to Obsidian's own paste. One block per line, one empty line per empty line, `•`-lines → `- `, real lists kept with nesting, blockquotes → `> `. Inline content goes through Obsidian's `htmlToMarkdown`, one line at a time. Headings from Cocoa HTML are guessed from the look, with profiles for Notes (body 13 px) and the Pages template (body 11 px), else ranked by size. The converter is pure (DOM + an injected inline converter), so it is tested in Node with linkedom and the saved clipboard dumps.
- **Copy for Mail and Notes** (`src/bridge/rich-copy.ts`): render the selection (or the note without front matter) with `MarkdownRenderer`, rewrite it into Mail's own shape (one `<div>` per line, `<div><br></div>`, `<h1>`–`<h4>`, real lists), make the RTF from that HTML with `textutil` using CSS sized to the Pages template, and write HTML + RTF + the Markdown source as text. This is "variant 5" in the research: it looks right in Pages and Mail, and in Notes H1 becomes Heading, not Title.
- **Images in the rich copy** (`src/bridge/local-media.ts`, 2027-01-01): Obsidian shows a vault image as `app://<id>/Users/<user>/…`, and `clean()` used to put that path into the HTML. Now `inlineImages` reads the picture into a `data:` URI, `splitPictures` (`web-archive.ts`) moves it into a web archive, and `dropLocalMedia` removes and counts whatever still has a local path, plus video, audio, iframes and PDFs.
  - Size: PNG, JPEG and GIF up to 1 MB unchanged; larger ones, WebP and SVG are redrawn at no more than 1600 px on the long side (PNG, or JPEG with a white background if the PNG is over 1 MB). 20 MB for all pictures of one copy.
  - RTF: `textutil` drops images, `data:` URIs included, so Notes and Pages (which read RTF) get none, as before. The picture data isn't sent to `textutil`.
  - The Markdown source (plain text) keeps only the file name of images with a local path. `file://` links stay if the user chose "Keep links".
  - **`data:` URIs in `public.html` don't work in Mail** (verified 2027-01-01, Mail 16, macOS 27.3): they show while composing, but not in the saved draft's preview or for the recipient. Mail sends them unchanged inside the HTML and makes no attachments.
  - So the copy offers `com.apple.webarchive` first: the HTML plus the image files, under made-up `webkit-fake-url://` addresses. Only if the copy has pictures. Verified 2027-01-01 (Mail 16, macOS 27.3) in a received email: Mail turns each picture into an inline attachment (`cid:`, `multipart/related`), placed in the text.
  - `public.html` then has `[image: name]` instead of the pictures. Keeping `data:` URIs there was rejected: if Mail fell back to them, the message would look right while composing and arrive without pictures.
  - RTFD (`com.apple.flat-rtfd`) is not offered: Notes and Pages read the RTF today and would probably switch to the RTFD, which would change the verified result there. It works in Mail too (also `cid:` attachments), but the web archive does the job without that risk. With the web archive on the clipboard, Pages still pastes the text with links and without pictures, as before.
  - The .docx was never affected: its pictures are named `image1.png`, …. Only the placeholder for a failed image could show a path; it now shows the alt text or file name.
- **Copy for Pages** (`src/bridge/pages-copy.ts`): the selection → IR → docx (existing writer, no Title) → `open -b` in Pages → ⌘A ⌘C through System Events → close without saving → bring Obsidian back. Pages puts its native data on the clipboard, and pasting that into a template document keeps the named styles (verified for template → template).
  - Needs Accessibility for Obsidian (osascript runs as Obsidian's child). Without it, or on any failure or timeout, it falls back to the rich-text copy and says why in a notice.
  - Success check: the pasteboard's `changeCount` went up after ⌘C and the clipboard holds `com.apple.iWork.TSPNativeData` (polled for 5 s).
- **No default hotkeys** (Obsidian guideline). The user assigns them.

## Round trip
`scripts/roundtrip-check.sh` (note → docx → Pages → Word export → `pages2obsidian`) passes for `Test Vault/Paste tests/outbound-sample.md` after two fixes in `pages2obsidian` (branch `fix/heading3bold-and-field-links`): "Heading 3 Bold" read as H3, and links from Pages' HYPERLINK complex fields.

## Asterisks after "Copy for Pages" (investigated 2026-11-29, unresolved)
Pasting into a document made from the template gives the right named styles and no duplicates, but every paragraph shows its style with an asterisk ("Heading 2*", list style "None*"): Pages keeps the pasted paragraphs' attributes as overrides. A template → template paste is clean, and so is a docx-derived → docx-derived paste.
- The writer now sets underline colour `auto` (Pages otherwise imports black, a real style difference). That removed one difference but not the asterisks.
- **docx can't express Pages' "natural" alignment** (paragraph field 1 = 4): `jc` left/start and even Pages' own Word export import as left (0). Opening an RTF file doesn't apply named styles either (all "Body*"), and Pages' AppleScript has no paragraph-style access.
- docx imports use Pages' stock stylesheet (style identifiers `text-20-paragraphstyle-…`); the template has `text-9-…`. Copying all differing attributes, list styles and identifiers of Body/Heading/Heading 2/None/Bullet from the imported document into a template copy did **not** remove the asterisks, so the match depends on something else (whole-stylesheet lineage, object references).
- Effect: the look is identical; only later edits of a style's attributes don't reach pasted paragraphs.

## To verify with the user (the agent shell can't press keys in other apps)
- Copy for Pages: does a document opened from our docx paste into a template document without duplicate styles ("Heading 2 1") or overrides? H3/H4 add "Heading 3 Bold"/"Heading 4" to the target, which is expected.
- How long the round trip takes and how much the windows flicker.
- Paste in from real ⌘V in Mail, Notes and Pages (tests replay the dumps as paste events only).
