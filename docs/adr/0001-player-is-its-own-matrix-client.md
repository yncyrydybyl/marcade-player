# The Player holds its own Matrix session

A standalone widget host has no client above it to act as the Widget Driver, so
the Player must hold its own authenticated Matrix session to fulfill widget
capability requests (send/read events, room state, to-device, OpenID tokens).
We decided the Player logs the user in directly and runs as a minimal Matrix
client, with its own access token and `device_id`. (Which SDK powers that client
is decided separately in ADR 0004 — it is `matrix-rust-sdk` in WASM, not
`matrix-js-sdk`.)

## Considered Options

- **Own login / own device (chosen).** Full Driver capability; the price is that
  the Player is a real Matrix client, with all that implies (session storage,
  device management, and the E2EE question).
- **Token handoff from the unsupported client.** Rejected: couples us to each
  foreign client's internals, is a security hazard (leaking access tokens through
  URLs/shared storage), and undermines the standalone independence that is the
  whole point of a fallback.
- **Guest / read-only.** Rejected: cannot fulfill real widget capabilities, so it
  fails the core purpose.
