#!/usr/bin/env bash
# Builds the Obsidian plugin, runs the tests and installs it into a vault.
# Usage: double-click (installs into ./Tasker-mirror), or
#        "Ω build obsidian-to-pages.command" <vault folder> [--refresh-styles "<Pages template>"]
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$PATH"

VAULT="${1:-Tasker-mirror}"
TEMPLATE=""
if [ "$2" = "--refresh-styles" ]; then TEMPLATE="$3"; fi
DEST="$VAULT/.obsidian/plugins/obsidian-to-pages"

build() {
  if [ -n "$TEMPLATE" ]; then
    echo "Refreshing styles from: $TEMPLATE"
    uv run -q --with python-snappy python -I scripts/extract-template-styles.py "$TEMPLATE" plugin/src/docx/template-styles.json || return 1
  fi
  (cd plugin && { [ -d node_modules ] || npm install; } && npm test && npm run build) || return 1
  [ -d "$VAULT/.obsidian" ] || { echo "Not a vault: $VAULT"; return 1; }
  mkdir -p "$DEST" && cp plugin/main.js plugin/manifest.json plugin/styles.css "$DEST/"
}

if build; then
  echo; echo "Done: plugin installed in $DEST (reload Obsidian or toggle the plugin to pick it up)."
  status=0
else
  echo; echo "Build FAILED (see the messages above)."
  status=1
fi
exit $status
