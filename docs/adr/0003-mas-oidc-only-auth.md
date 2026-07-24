# Authentication is OIDC-native (MAS) only

The Player authenticates users exclusively through next-generation Matrix auth —
OIDC-native login delegated to a Matrix Authentication Service (MAS, MSC3861) — via
`matrix-js-sdk`'s OIDC support. Legacy `m.login.password` / SSO login flows are not
supported.

## Consequences

- Homeservers that have not yet moved to MAS/OIDC-native auth cannot be used with
  the Player. Accepted deliberately: this is a forward-looking research player, and
  a single modern auth path keeps the client thin.
- Aligns cleanly with the E2EE stack (ADR 0002) and cross-signing, which the OIDC
  world assumes; avoids maintaining two divergent auth+device-setup code paths.
