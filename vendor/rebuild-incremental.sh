#!/bin/bash
# Incremental rebuild: recompile wasm from the current working tree (patch 0003
# already applied there) + re-run the mandatory post-processing. Skips
# clean/checkout/unshallow/reset/patch/workspace-edit because those are already
# in place from the last full build. Use build-wasm-bindings.sh for a clean build.
set -uo pipefail
cd "$(dirname "$0")"

echo "==> sanity: patch 0003 present in working tree?"
grep -q "matrix_sdk_base::sleep::sleep" rust_modules/matrix-rust-sdk/crates/matrix-sdk/src/authentication/oauth/mod.rs \
  && echo "    ok (wasm-aware sleep)" || { echo "    MISSING — abort"; exit 1; }

echo "==> sanity: patch 0005 present in working tree?"
grep -q "encoded.contains('/')" rust_modules/matrix-rust-sdk/crates/matrix-sdk/src/authentication/oauth/qrcode/login.rs \
  && echo "    ok (url-safe device id)" || { echo "    MISSING — abort"; exit 1; }

echo "==> compile (second web build, release)"
set -e
yarn ubrn:web:build:release

echo "==> 9b: fix 'async public' modifier ordering"
sed -i -E 's/\basync (public|private|protected|static)\b/\1 async/g' src/generated/*.ts || true

echo "==> 9c: dedupe duplicate top-level fns in wasm-bindgen glue"
node dedupe-wasm-glue.mjs src/generated/wasm-bindgen/index.js || true

echo "==> 9d: make duplicate wasm export names unique"
node dedupe-wasm-exports.mjs src/generated/wasm-bindgen/index_bg.wasm || true

echo "==> 10: load wasm by URL in index.web.ts"
[ -f src/index.web.ts ] && sed -i.bak -E "s/index_bg\\.wasm/index_bg.wasm?url/" src/index.web.ts || true

echo "==> 11: wasm-opt (optional)"
WASM=src/generated/wasm-bindgen/index_bg.wasm
if command -v wasm-opt >/dev/null 2>&1 && [ -f "$WASM" ]; then
  wasm-opt -Oz "$WASM" -o "$WASM.tmp" && mv "$WASM.tmp" "$WASM" && echo "    optimized"
else
  echo "    skipped (no wasm-opt or no file)"
fi

echo "==> done."; ls -la --time-style=+%H:%M src/generated/wasm-bindgen/index_bg.wasm
