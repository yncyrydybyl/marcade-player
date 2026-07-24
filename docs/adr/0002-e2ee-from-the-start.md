# End-to-end encryption is in scope from the start

Because the Player is a real Matrix client (ADR 0001) and most real Matrix rooms
are encrypted, the Player supports E2EE from day one. Since the client is built on
`matrix-rust-sdk` in WASM (ADR 0004), crypto is native to that SDK — there is no
separate crypto library to wire in. The Widget Driver decrypts inbound events and
room state before handing them to a Widget, and encrypts outbound events, so the
fallback works in encrypted rooms — not only unencrypted ones.

## Consequences

- We take on the full crypto stack early: WASM bundle, device management,
  cross-signing/verification, and encrypted session storage. This is a large,
  front-loaded cost accepted deliberately.
- "Widgets in E2EE rooms" (key sharing, to-device, decryption boundaries) is both
  our hardest surface and a primary subject of the Widget API weakness study — so
  building it early feeds that goal rather than deferring it.
