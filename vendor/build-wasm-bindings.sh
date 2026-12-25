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

# NOTE: the uniffi-0.29.4 downgrade patch (0001) is intentionally dropped for the
# 0.17 bump — ubrn 0.31.0-3 targets uniffi 0.31 natively, matching 0.17's uniffi
# 0.31, so no downgrade is needed (see docs/sdk-bump-0.17-runbook.md step 4).

# NOTE: patch 0002 (expose QrCodeData::to_bytes) is dropped for the 0.17 bump —
# `QrCodeData::to_bytes` is now provided upstream in 0.17 (qr_code.rs), so
# re-adding it would be a duplicate method definition. Nothing to apply.

echo "==> 5a3: wasm-aware sleep in RFC8628 device-code exchange (tokio::time::sleep traps on wasm)"
git -C rust_modules/matrix-rust-sdk apply ../../patches/0003-wasm-aware-device-code-sleep.patch \
  && echo "    ok" || echo "    device-code-sleep patch FAILED"

echo "==> 5a4: surface the real QR-login error across the FFI (Unknown carries detail)"
git -C rust_modules/matrix-rust-sdk apply ../../patches/0004-surface-qr-login-error-detail.patch \
  && echo "    ok" || echo "    error-detail patch FAILED"

echo "==> 5a5: url-safe QR device id (avoid '/'+'+' so grant-side GET /devices/{id} matches)"
git -C rust_modules/matrix-rust-sdk apply ../../patches/0005-url-safe-device-id.patch \
  && echo "    ok" || echo "    url-safe-device-id patch FAILED"

echo "==> 5a6: drop the unconditional matrix-sdk/experimental-search feature (0.17 forces"
echo "         it in the ffi dep array; it pulls tantivy→fs4→rustix→errno which does NOT"
echo "         build on wasm32-unknown-unknown). Search is unused by the Player."
git -C rust_modules/matrix-rust-sdk apply ../../patches/0006-drop-experimental-search-wasm-incompatible.patch \
  && echo "    ok" || echo "    drop-experimental-search patch FAILED"

echo "==> 5a7: model NeoBoard's msc3846 turn_servers + msc4039 upload_file widget caps"
echo "         (unknown caps are dropped in compiled Rust, so they must be added here,"
echo "         not in the generated TS — this is what unblocks NeoBoard-in-Marcade)"
git -C rust_modules/matrix-rust-sdk apply ../../patches/0007-widget-caps-turn-servers-and-upload-file.patch \
  && echo "    ok" || echo "    widget-caps-turn-upload patch FAILED"

echo "==> 5a8: read_events limit u64+saturate (NeoBoard sends Number.MAX_SAFE_INTEGER)"
echo "         + MSC3846 watch/unwatch/update_turn_servers so E2EE NeoBoard (realtime"
echo "         collab) doesn't crash on the unknown widget action"
git -C rust_modules/matrix-rust-sdk apply ../../patches/0008-widget-readevents-limit-and-msc3846-turn.patch \
  && echo "    ok" || echo "    readevents-limit+turn patch FAILED"
git -C rust_modules/matrix-rust-sdk apply ../../patches/0009-surface-user-code-before-protocol-accepted.patch \
  && echo "    ok" || echo "    readevents-limit+turn patch FAILED"

echo "==> 5a10: forward the encrypted flag on to-device messages to widgets (MSC3819);"
echo "          without it matrix-js-sdk drops decrypted MatrixRTC call keys"
git -C rust_modules/matrix-rust-sdk apply ../../patches/0010-widget-to-device-encrypted-flag.patch \
  && echo "    ok" || echo "    to-device-encrypted-flag patch FAILED"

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
