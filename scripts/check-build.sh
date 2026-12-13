#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
for asset in server/build/index.js public/index.html public/login.html \
    public/assets/{app,auth}.bundle.js node_modules/@xterm/xterm/css/xterm.css \
    public/assets/pdf/{pdf,pdf.worker}.mjs public/assets/THIRD-PARTY-NOTICES.txt; do
  if [[ ! -s "$asset" ]]; then
    echo "Missing build output: $asset. Run npm ci and npm run build on the build machine, or extract a complete offline bundle." >&2
    exit 1
  fi
done
if [[ "${1:-}" == "--tests" ]]; then
  for module in preferences workbench-model filesystem-api http paths; do
    if [[ ! -s "test/build/$module.js" ]]; then
      echo "Missing test/build/$module.js. Rebuild the package with npm run build." >&2
      exit 1
    fi
  done
fi
