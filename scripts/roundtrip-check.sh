#!/bin/bash
# Round-trip check of the shared format spec (_claude-knowledge "Obsidian and Apple apps format mapping"):
# note → docx (this plugin, via `obsidian eval`) → Pages → Word export → Markdown (pages2obsidian's docx2md).
# Prints a diff of the note against what comes back; exit 0 when they match.
# Usage: scripts/roundtrip-check.sh <vault name> <note path in vault>
# Needs: Obsidian running with the vault open and this plugin enabled, Pages, uv, ~/local_git/pages-zettel-to-obsidian.
set -euo pipefail
vault="${1:?vault name}"; note="${2:?note path}"
p2o="$HOME/local_git/pages-zettel-to-obsidian"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
name="roundtrip-$$"
obsidian vault="$vault" eval code="(async()=>{const d=await app.plugins.plugins['obsidian-to-pages'].api.docx('$note');require('fs').writeFileSync('$tmp/$name.docx',Buffer.from(d));return d.length})()" >/dev/null
open -g -b com.apple.Pages "$tmp/$name.docx"
for _ in $(seq 1 60); do
  [ "$(osascript -e "tell application id \"com.apple.Pages\" to exists document \"$name\"" 2>/dev/null)" = true ] && break; sleep 0.5
done
osascript -e "tell application id \"com.apple.Pages\" to export document \"$name\" to POSIX file \"$tmp/out.docx\" as Microsoft Word" \
          -e "tell application id \"com.apple.Pages\" to close document \"$name\" saving no"
(cd "$p2o" && uv run python -c "import sys; from pathlib import Path; from pages2obsidian.docx2md import convert; sys.stdout.write(convert(Path(sys.argv[1])).markdown)" "$tmp/out.docx") \
  | sed '1{/^# /d;}' | sed '/./,$!d' > "$tmp/back.md"
# Source: drop front matter; compare with blank lines normalised.
vault_dir="$(obsidian vault="$vault" eval code="app.vault.adapter.basePath" | sed 's/^=> //')"
sed '1{/^---$/,/^---$/d;}' "$vault_dir/$note" > "$tmp/src.md"
# Blank lines next to a heading render the same either way, so they are ignored; others must match.
norm() { awk '{l[NR]=$0} END{for(i=1;i<=NR;i++){ if(l[i]=="" && (l[i-1]~/^#/ || l[i+1]~/^#/ || l[i-1]=="")) continue; print l[i] }}' "$1" | sed '/./,$!d'; }
if diff <(norm "$tmp/src.md") <(norm "$tmp/back.md"); then echo "Round trip OK: $note"; else echo "Round trip differs (< source, > back from Pages)"; exit 1; fi
