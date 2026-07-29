#!/bin/bash
# Marcade rust-sdk WASM bindings build (adapted from aurora's recipe for ref 73449f4).
# Two-pass ubrn web build; wasm-opt optional (binaryen not required).
set -uo pipefail
cd "$(dirname "$0")"

echo "==> 1: clean"
yarn ubrn:clean || true

echo "==> 2: checkout rust-sdk @ pinned ref"
yarn ubrn:checkout

echo "==> 3: reset checkout"
git -C rust_modules/matrix-rust-sdk reset --hard HEAD

echo "==> 4: unshallow (needed for patch context)"
git -C rust_modules/matrix-rust-sdk fetch --unshallow || git -C rust_modules/matrix-rust-sdk fetch --depth=1000 || true

echo "==> 5: apply uniffi 0.29.4 downgrade patch"
git -C rust_modules/matrix-rust-sdk apply ../../patches/0001-Downgrade-uniffi-to-0.29.4.patch \
  && echo "    ok" || { echo "    PATCH FAILED"; exit 1; }

echo "==> 5a2: expose QrCodeData::to_bytes in the FFI (needed to render the login QR)"
git -C rust_modules/matrix-rust-sdk apply ../../patches/0002-expose-qrcodedata-to-bytes.patch \
  && echo "    ok" || echo "    to_bytes patch FAILED"

echo "==> 5a3: wasm-aware sleep in RFC8628 device-code exchange (tokio::time::sleep traps on wasm)"
git -C rust_modules/matrix-rust-sdk apply ../../patches/0003-wasm-aware-device-code-sleep.patch \
  && echo "    ok" || echo "    device-code-sleep patch FAILED"

echo "==> 5a4: surface the real QR-login error across the FFI (Unknown carries detail)"
git -C rust_modules/matrix-rust-sdk apply ../../patches/0004-surface-qr-login-error-detail.patch \
  && echo "    ok" || echo "    error-detail patch FAILED"

echo "==> 5a5: url-safe QR device id (avoid '/'+'+' so grant-side GET /devices/{id} matches)"
git -C rust_modules/matrix-rust-sdk apply ../../patches/0005-url-safe-device-id.patch \
  && echo "    ok" || echo "    url-safe-device-id patch FAILED"

echo "==> 5b: raise recursion_limit on matrix-sdk (nightly rustc hits async layout depth limit)"
LIBRS=rust_modules/matrix-rust-sdk/crates/matrix-sdk/src/lib.rs
grep -q 'recursion_limit' "$LIBRS" || sed -i '1i #![recursion_limit = "512"]' "$LIBRS"

echo "==> 6: remove bindings/wasm from workspace (first pass)"
sed -i.bak '/bindings\/wasm/d' rust_modules/matrix-rust-sdk/Cargo.toml

echo "==> 7: first web build (generates the wasm binding crate)"
yarn ubrn:web:build:release || echo "    (first pass may warn/err - expected)"

echo "==> 8: add bindings/wasm back to workspace"
sed -i.bak '/"xtask",/a\    "bindings/wasm",' rust_modules/matrix-rust-sdk/Cargo.toml

echo "==> 9: second web build (release)"
set -e
yarn ubrn:web:build:release

echo "==> 9b: fix invalid 'async public' modifier ordering in generated TS (esbuild rejects it)"
sed -i -E 's/\basync (public|private|protected|static)\b/\1 async/g' src/generated/*.ts || true

echo "==> 9c: dedupe duplicate top-level fns in wasm-bindgen glue (ES-module syntax error)"
node dedupe-wasm-glue.mjs src/generated/wasm-bindgen/index.js || true

echo "==> 9d: make duplicate wasm export names unique (spec requires unique exports)"
node dedupe-wasm-exports.mjs src/generated/wasm-bindgen/index_bg.wasm || true

echo "==> 10: load wasm by URL in index.web.ts"
[ -f src/index.web.ts ] && sed -i.bak -E "s/index_bg\\.wasm/index_bg.wasm?url/" src/index.web.ts || true

echo "==> 11: wasm-opt (size optimize + strip DWARF)"
WASM=src/generated/wasm-bindgen/index_bg.wasm
# Resolve wasm-opt from PATH or the repo's node_modules (binaryen is a dev dep,
# so this normally runs even when wasm-opt isn't installed globally). Without it
# the wasm ships unstripped/unoptimized (~53MB vs ~33MB after -Oz).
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

echo "==> done. generated:"; ls -la src/generated 2>/dev/null | head
