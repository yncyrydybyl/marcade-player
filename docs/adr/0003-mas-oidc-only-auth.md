# Authentication is OIDC-native (MAS) only

The Player authenticates users exclusively through next-generation Matrix auth —
OIDC-native login delegated to a Matrix Authentication Service (MAS, MSC3861) — via
`matrix-rust-sdk`'s OIDC support (ADR 0004; there is no `matrix-js-sdk` dependency).
Legacy `m.login.password` and legacy `m.login.sso` flows are not supported.

> **Update:** [ADR 0011](0011-qr-plus-sso-with-recovery-ui.md) adds an OIDC-native
> **SSO** login path (the MAS popup flow in `src/matrix/oidc.ts`) alongside QR login.
> "SSO login flows are not supported" above means *legacy* `m.login.sso`, not the
> OIDC-native SSO that 0011 ships.

## Consequences

- Homeservers that have not yet moved to MAS/OIDC-native auth cannot be used with
  the Player. Accepted deliberately: this is a forward-looking research player, and
  a single modern auth path keeps the client thin.
- Aligns cleanly with the E2EE stack (ADR 0002) and cross-signing, which the OIDC
  world assumes; avoids maintaining two divergent auth+device-setup code paths.
