# ADR 0014 — The widget host is built on toger5's matrix-widget-sdk

Status: Accepted (2026-12-25). Supersedes the driver/pump parts of ADR 0004, 0006 and
0009 (the rust-sdk built-in widget driver and our clean-room pump).

## Decision

1. Each rendered widget gets one `WidgetHostDriver` from **`@matrix-widget-sdk/host`**
   (Apache-2.0; crates `matrix-widget-host-driver`, `-backend-interface`, `-actions`).
   It owns handshake, capability checks and room subscriptions.
2. Marcade implements the two host interfaces **in TypeScript**:
   - `MatrixBackend` — a thin adapter over our matrix-rust-sdk WASM client (one
     instance per room, as the interface prescribes);
   - `WidgetHostPlatform` — iframe, consent UI, always-on-screen, ready signal.
3. **Legacy widgets** (`matrix-widget-api`) run through
   **`@matrix-widget-sdk/compat-wrapper`**; new widgets speak MSC4412 directly.
4. The Matrix client stays our **vendored matrix-rust-sdk fork** (ADR 0005) for now;
   `matrix-sdk-uniffi-js` from the same repo is evaluated as its replacement once our
   patches 0003–0005/0009 are upstream or carried there.
5. The AGPL `packages/widget-host` app is **reference only**, never copied (keeps
   ADR 0010's licence freedom).
6. Versions are **pinned**; the SDK is pre-1.0. Our backend adapter has a conformance
   test against the SDK's `InMemoryBackend` loopback.

## Consequences

- Patches 0007, 0008, 0010 (widget driver fixes in the rust-sdk) become obsolete and
  are dropped once v2 no longer calls `makeWidgetDriver`.
- Two WASM modules load (client + host driver). Budget: host driver ≤ 1 MB gz, loaded
  lazily on first widget open.
- Gaps found in the SDK go upstream as issues/PRs to toger5, logged here as *Learning*.

## Amendment (2026-12-25): drop our SDK fork for `matrix-sdk-uniffi-js`

Replaces §4. The Matrix client moves to toger5's browser build
**`matrix-sdk-uniffi-js`** (same repo; Apache-2.0); `vendor/` is removed at V7.

1. Per-patch check of our fork against it: [`docs/v2/sdk-fork-migration.md`](../v2/sdk-fork-migration.md).
   Obsolete or covered: 0003 (fixed upstream; verify at the pin), 0006, 0007, 0008,
   0010, the msc3869 branch. **Still needed: 0004, 0005, 0009** (QR login).
2. What we need goes **upstream**: the three QR patches as matrix-rust-sdk PRs; build
   needs (a hook for edits to existing files, an npm release) as issues/PRs to toger5.
   Until merged we carry them as a small overlay on his build, never as our own fork.
3. Accepted trade-offs: we follow his SDK pin and an unreleased ubrn branch; in return
   we get a newer SDK, the widget-host additions (raw events, full/extra state) and a
   size-tuned build (~6.7 MB gz).
