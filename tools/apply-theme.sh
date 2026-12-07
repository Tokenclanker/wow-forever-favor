#!/usr/bin/env bash
# Fork-only "tooltip" theme: puts fork-theme.css (after the author's stylesheets) and its font on every page.
# Idempotent; run by tools/sync-upstream.sh after each merge, or by hand. Then run node scripts/stamp.mjs (it stamps
# the author's four pages); the fork's own pages get fork-theme.css's content hash here.
set -euo pipefail
FONT='https://fonts.googleapis.com/css2?family=Alegreya+Sans:wght@400;500;700;800\&display=swap'
for f in index.html favor.html writs.html money.html craft.html disenchant.html; do
  [ -f "$f" ] || continue
  sed -i -E "s#https://fonts\.googleapis\.com/css2\?family=[^\"]*#${FONT}#" "$f"
  grep -q 'href="fork-theme.css' "$f" || sed -i 's|^</head>|<link rel="stylesheet" href="fork-theme.css">\n</head>|' "$f"
done
V=$(sha1sum fork-theme.css | cut -c1-8)
for f in craft.html disenchant.html; do
  if [ -f "$f" ]; then sed -i -E "s#href=\"fork-theme\.css(\?v=[^\"]*)?\"#href=\"fork-theme.css?v=$V\"#" "$f"; fi
done
