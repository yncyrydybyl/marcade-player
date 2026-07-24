# Vendor our own matrix-rust-sdk fork from the start

The Player vendors and builds its own fork of `matrix-rust-sdk` from day one,
rather than tracking an upstream release tag and forking only if forced. FITKO's
`fit-neo-web` already runs exactly this model (its `ubrn.config.yaml` points at a
vendored `neo-rust-sdk/matrix-rust-sdk` directory), which proves the workflow is
sustainable.

## Considered Options

- **Own fork from the start (chosen).** Two forces make a fork effectively
  unavoidable, so we adopt it deliberately rather than drifting into it: (1) with
  `defaultFeatures: false` the Widget Driver in `matrix-sdk-ffi` must be turned on
  via the right feature, which we control in the fork; (2) the project's second
  goal — probing Matrix Widget API weaknesses — needs us to patch and instrument
  the driver itself (e.g. defeat/observe capability negotiation, add MSCs). A fork
  is the natural home for both.
- **Track an upstream tag, fork only if needed.** Rejected: the two forces above
  make the fork near-certain, so starting on upstream tags just defers the
  inevitable and adds a migration step later.

## Consequences

- We own an ongoing rebase burden against `matrix-rust-sdk` upstream.
- The fork becomes the primary workbench for the weakness study — instrumented
  driver builds live here, separate from the Player's TypeScript layer.
