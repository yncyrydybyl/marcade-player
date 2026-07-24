# vendor/ — matrix-rust-sdk fork (Apache-2.0)

Our fork of `matrix-rust-sdk` (ADR 0005), built to WASM/FFI bindings via the
`fit-neo-web`-style ubrn pipeline (ADR 0004). This directory stays **Apache-2.0**
and carries its own license/NOTICE — it is NOT covered by the repo's BSL license.

Expected to be a git submodule (or vendored checkout) plus the ubrn build config.
Kept separate from `/src` to keep the licensing boundary clean (ADR 0009/0010).
