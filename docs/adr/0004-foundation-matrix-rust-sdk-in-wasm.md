# Foundation is matrix-rust-sdk compiled to WASM, not matrix-js-sdk

The Player's Matrix client (ADR 0001) is built on `matrix-rust-sdk` compiled to
WebAssembly and exposed to TypeScript via uniffi bindings
(`uniffi-bindgen-react-native`), rather than on `matrix-js-sdk`. The decisive
factor is that `matrix-sdk-ffi` ships a **native Widget Driver**
(`makeWidgetDriver` / `WidgetDriverInterface`): the entire Widget API state
machine and E2EE live in Rust, and the TypeScript side is a thin `postMessage`
pump between the iframe and the driver handle. On `matrix-js-sdk` we would instead
implement the `WidgetDriver` ourselves against `matrix-widget-api`.

## Considered Options

- **matrix-rust-sdk in WASM (chosen).** Widget Driver and crypto (ADR 0002) come
  for free from the SDK. Two local reference projects de-risk it: `aurora`
  (element-hq) shows the widget wiring (~100-line `WidgetViewModel` + iframe pump),
  and FITKO's `fit-neo-web` (gitlab.opencode.de/fitko/matrix-g2x) shows a
  reproducible, feature-trimmed build pipeline (pinned toolchain, `ubrn.config.yaml`
  with `defaultFeatures: false`, Makefile). Price: a young cargo/uniffi/wasm build
  chain and a heavy WASM payload; almost no third-party precedent beyond these two.
- **matrix-js-sdk + matrix-widget-api.** Rejected: more mature and better
  documented, but we would hand-write and own the Widget Driver, and crypto would
  be a separately wired `matrix-sdk-crypto-wasm`. More of exactly the code we want
  to reuse rather than write.

## Consequences

- Build approach: start from `fit-neo-web`'s ubrn/Makefile pipeline, generate our
  own trimmed bindings from the start (not `aurora`'s 51 MB full-surface vendored
  bindings). `aurora` is a **reference only, not a copy source** — its widget pump
  is AGPL-3.0, so we clean-room reimplement it to preserve license freedom
  (see ADR 0009).
- The Widget Driver being in `matrix-sdk-ffi` with `defaultFeatures: false` means
  the widget feature must be explicitly enabled when building the FFI — which feeds
  directly into ADR 0005.
