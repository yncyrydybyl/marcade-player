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

echo "==> sanity: patch 0007 present in working tree?"
grep -q "town.robin.msc3846.turn_servers" rust_modules/matrix-rust-sdk/crates/matrix-sdk/src/widget/capabilities.rs \
  && echo "    ok (turn/upload widget caps)" || { echo "    MISSING — abort"; exit 1; }

echo "==> sanity: patch 0008 present in working tree?"
grep -q "u32::MAX as u64" rust_modules/matrix-rust-sdk/crates/matrix-sdk/src/widget/machine/mod.rs \
  && grep -q "WatchTurnServers" rust_modules/matrix-rust-sdk/crates/matrix-sdk/src/widget/machine/from_widget.rs \
  && echo "    ok (read_events limit u64 + msc3846 turn)" || { echo "    MISSING — abort"; exit 1; }

echo "==> sanity: patch 0009 present in working tree?"
grep -q "surface the RFC8628" rust_modules/matrix-rust-sdk/crates/matrix-sdk/src/authentication/oauth/qrcode/login.rs \
  && echo "    ok (user_code before protocol_accepted)" || { echo "    MISSING — abort"; exit 1; }
echo "==> sanity: patch 0010 present in working tree?"
grep -q "Marcade patch 0010" rust_modules/matrix-rust-sdk/crates/matrix-sdk/src/widget/matrix.rs \
  && echo "    ok (to-device encrypted flag)" || { echo "    MISSING — abort"; exit 1; }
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

echo "==> 11: wasm-opt (size optimize + strip DWARF)"
WASM=src/generated/wasm-bindgen/index_bg.wasm
# Resolve wasm-opt from PATH or the repo's node_modules (binaryen dev dep).
WASM_OPT="$(command -v wasm-opt || true)"
for cand in ./node_modules/.bin/wasm-opt ../node_modules/.bin/wasm-opt; do
  [ -n "$WASM_OPT" ] && break
  [ -x "$cand" ] && WASM_OPT="$cand"
done
if [ -n "$WASM_OPT" ] && [ -f "$WASM" ]; then
  before=$(wc -c <"$WASM")
  "$WASM_OPT" -Oz --strip-debug --strip-dwarf "$WASM" -o "$WASM.tmp" && mv "$WASM.tmp" "$WASM"
  echo "    optimized: $before -> $(wc -c <"$WASM") bytes"
else
  echo "    skipped (no wasm-opt or no file)"
fi

echo "==> done."; ls -la --time-style=+%H:%M src/generated/wasm-bindgen/index_bg.wasm
