#!/usr/bin/env sh
# Builds the web app into site/dist: the WebAssembly renderer with stills and
# animation frames, the scene worker, the description of every option the
# controls are made from, the licences of the crates in both WebAssembly
# files, then the pages with their pixel font, palettes and icons. Run
# `npm ci` in site/ once before, and have cargo-about installed
set -eu
cd "$(dirname "$0")/.."

sh web/build-app.sh
sh web/build-scene.sh
cargo run --quiet -p isotrail-options --example describe -- site/src/options.json
node site/scripts/notices.mjs
npm --prefix site run build
