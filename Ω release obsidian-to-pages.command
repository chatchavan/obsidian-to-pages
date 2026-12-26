#!/usr/bin/env bash
# Publishes a release for BRAT on GitHub: bumps the version, builds, tests,
# commits, tags, pushes and creates a GitHub release with main.js, manifest.json and styles.css.
# Usage: double-click (bumps the patch version) or  "Ω release obsidian-to-pages.command" [x.y.z]
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$PATH"

release() {
  [ -z "$(git status --porcelain)" ] || { echo "Commit or stash your changes first."; git status --short; return 1; }
  local cur next
  cur=$(node -p "require('./plugin/manifest.json').version") || return 1
  next="${1:-$(node -p "const [a,b,c]='$cur'.split('.').map(Number); [a,b,c+1].join('.')")}"
  echo "Releasing $cur -> $next"
  node -e "
    const fs=require('fs'), v='$next';
    for (const f of ['plugin/manifest.json','manifest.json','plugin/package.json']) {
      const j=JSON.parse(fs.readFileSync(f,'utf8')); j.version=v; fs.writeFileSync(f, JSON.stringify(j,null,2)+'\n');
    }
    const m=JSON.parse(fs.readFileSync('plugin/manifest.json','utf8'));
    const vs=JSON.parse(fs.readFileSync('versions.json','utf8')); vs[v]=m.minAppVersion;
    fs.writeFileSync('versions.json', JSON.stringify(vs,null,2)+'\n');" || return 1
  (cd plugin && { [ -d node_modules ] || npm install; } && npm test && npm run build) || return 1
  git add manifest.json versions.json plugin/manifest.json plugin/package.json &&
  { git diff --cached --quiet || git commit -q -m "Release $next"; } &&
  git tag "$next" &&
  git push -q origin HEAD "$next" &&
  gh release create "$next" plugin/main.js plugin/manifest.json plugin/styles.css --title "$next" --notes "Release $next" || return 1
}

if release "$1"; then
  echo; echo "Done: released. In Obsidian, BRAT → 'Check for updates to all beta plugins' installs it."
  status=0
else
  echo; echo "Release FAILED (see the messages above)."
  status=1
fi
exit $status
