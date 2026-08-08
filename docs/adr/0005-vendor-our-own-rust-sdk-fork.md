# Vendor our own matrix-rust-sdk fork from the start

The Player vendors and builds its own fork of `matrix-rust-sdk` from day one,
rather than tracking an upstream release tag and forking only if forced. FITKO's
`fit-neo-web` already runs exactly this model (its `ubrn.config.yaml` points at a
vendored `neo-rust-sdk/matrix-rust-sdk` directory), which proves the workflow is
sustainable.

## Considered Options

- **Own fork from the start (chosen).** Correction (verified during Step 1): the
  Widget Driver (`makeWidgetDriver` / `generateWebviewUrl`) is compiled
  *unconditionally* into `matrix-sdk-ffi` — it is NOT behind a cargo feature
  (cargo rejects `experimental-widgets` on `matrix-sdk-ffi`; aurora builds the
  driver with just `native-tls,js,indexeddb`). So feature-enablement does NOT
  require a fork. The fork is justified by the project's second goal alone:
  probing Matrix Widget API weaknesses needs us to patch and instrument the driver
  itself (defeat/observe capability negotiation, add MSCs) — a fork is the natural
  home for that. We also already vendor a pinned checkout + uniffi downgrade patch,
  which is fork-shaped regardless.
- **Track an upstream tag, fork only if needed.** Rejected: the two forces above
  make the fork near-certain, so starting on upstream tags just defers the
  inevitable and adds a migration step later.

## Consequences

- We own an ongoing rebase burden against `matrix-rust-sdk` upstream.
- The fork becomes the primary workbench for the weakness study — instrumented
  driver builds live here, separate from the Player's TypeScript layer.

## Update (2026-08-07): 0.15 → 0.17 bump — toolchain + patch-set changes

The 0.15 → 0.17 SDK bump (ADR 0004 update) was a **combined SDK + ubrn + uniffi
migration**, executed via `docs/sdk-bump-0.17-runbook.md`. Pins and fork-patch
changes:

- **ubrn:** `uniffi-bindgen-react-native` **0.29.x → 0.31.0-3** (npm), so it targets
  uniffi 0.31 natively — matching 0.17's uniffi 0.31.
- **JS runtime:** ubrn 0.31 factors its generated-binding runtime into the
  **`@ubjs/core`** package (0.31.0-3). The app now declares it as a dependency (the
  0.29 generator inlined the runtime; 0.31 imports it as a bare specifier).
- **wasm-bindgen CLI:** must equal the SDK-pinned crate version, **0.2.114** at
  0.17 (bumped from the 0.2.105 CLI used for 0.15). Schema mismatch otherwise fails
  the `wasm-bindgen` step.
- **Fork patches** (`vendor/patches/`):
  - `0001` (uniffi 0.29.4 downgrade) — **dropped**; ubrn/uniffi 0.31 need no downgrade.
  - `0002` (expose `QrCodeData::to_bytes`) — **dropped**; provided upstream in 0.17.
  - `0003`, `0005` — apply cleanly at 0.17, unchanged.
  - `0004` (surface QR-login error detail) — **regenerated** against 0.17's `qr_code.rs`.
  - `0006` (drop the unconditional `matrix-sdk/experimental-search`) — **new**: 0.17
    force-enables it in the ffi dep array; it pulls `tantivy → fs4 → rustix → errno`,
    which does not build on `wasm32-unknown-unknown`. Search is unused by the Player.
