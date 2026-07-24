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
