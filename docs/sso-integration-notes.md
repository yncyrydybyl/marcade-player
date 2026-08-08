# SSO / OIDC login integration notes (Phase 2 P2b, Teil 1)

New self-contained module: **`src/matrix/oidc.ts`**. It adds an SSO/OIDC login
path against MAS (`matrix.datanauten.de`, issuer `https://matrix.datanauten.de/auth/`,
MSC2965) as an alternative to QR login (ADR 0008). No changes were made to
`src/App.tsx` or `src/matrix/login.ts` — the UI wiring below is for the main
thread to apply.

## FFI surface used (0.17 bindings)

The rust-sdk exposes the OAuth 2.0 Authorization Code flow on the `Client`
(verified in `vendor/src/generated/matrix_sdk_ffi.ts` and the vendored Rust):

- `client.urlForOauth(oauthConfiguration, prompt?, loginHint?, deviceId?, additionalScopes?)`
  → `OAuthAuthorizationData` with `loginUrl(): string`.
- `client.loginWithOauthCallback(callbackUrl)` → completes the flow.
- `client.abortOauthAuth(authorizationData)` → cancels an in-flight flow.
- `client.homeserverLoginDetails()` → `HomeserverLoginDetails` with
  `supportsOauthLogin()`, `supportedOauthPrompts()`, `supportsSsoLogin()`
  (capability detection, if we want to show/hide the button).

`OAuthConfiguration` fields: `clientName?`, `redirectUri`, `clientUri`,
`logoUri?`, `tosUri?`, `policyUri?`, `staticRegistrations: Map<string,string>`
(empty ⇒ dynamic client registration with MAS, same as the QR path).
`OAuthPrompt` variants: `Create | Login | Consent | Unknown`.

## Decisive constraint: popup, not full-page redirect

`urlForOauth` stores the PKCE verifier + CSRF `state` **in memory only**, inside
the live `Client` (`OAuthAuthData.authorization_data`, a `Mutex<HashMap>`; see
`vendor/rust_modules/.../authentication/oauth/auth_code_builder.rs:157` and
`mod.rs` `finish_authorization` → `.remove(&state)`). Nothing is written to the
IndexedDB/crypto store. `finish_login` looks the state up there and returns
`InvalidState` if it is missing.

Consequence: a classic full-page redirect to MAS tears down the WASM client, so
the verifier is gone on return and `loginWithOauthCallback` fails
deterministically. **The same `Client` instance that called `urlForOauth` must
call `loginWithOauthCallback`.** The module therefore drives MAS in a **popup**:
the opener keeps the live client, the popup returns to `redirectUri` (same
origin), posts its URL back, and the opener completes the flow. (This is why the
task's "redirect back to app-origin" is realized as a same-origin popup callback
rather than a top-level redirect. A top-level redirect would require the SDK to
persist the validation data, which 0.17 does not.)

## Exported functions

Recommended, end-to-end:

- `loginWithOidcPopup(config, opts?) => Promise<client>` — start + popup + complete
  on one live client. Rejects (and aborts) on popup-blocked / closed-early /
  MAS-error / `opts.signal` abort.
- `handleOidcPopupCallback(): boolean` — call once on app start; if the page is
  the OIDC callback popup it posts its URL to the opener, closes, and returns
  `true` (render a spinner / nothing). Returns `false` otherwise.

Lower-level (manual driving; same-client rule applies):

- `startOidcLogin(config, opts?) => Promise<{ client, authorizationData, loginUrl }>`
  — wipes stores + clears the persisted session (like `login.ts` `login`), builds
  a fresh client against `HOMESERVER`, returns the MAS authorization URL.
- `completeOidcLogin(client, callbackUrl, signal?) => Promise<client>` —
  `loginWithOauthCallback` + `persistSession`, returns the logged-in client.
- `abortOidcLogin(client, authorizationData) => Promise<void>` — best effort.

Helpers: `isOidcCallbackUrl(url?)`, `readOidcError(url?)`, and the constants
`OIDC_POPUP_MESSAGE`, `OIDC_RECOVERY_NOTE`.

Types: `OidcLoginConfig` (`clientName`, `redirectUri`, `clientUri`, optional
`logoUri`/`tosUri`/`policyUri`) and `OidcStartOptions` (`register?`,
`loginHint?`, `deviceId?`, `additionalScopes?`, `signal?`).

Reuses from `login.ts`: `buildClient`, `wipeMatrixStores`,
`clearPersistedSession`, `persistSession`. Reuses `HOMESERVER` from `config.ts`.

## How App.tsx / login.ts should wire it in

1. **"Log in with SSO" button** in the login card (next to the QR button), e.g.:

   ```ts
   import { loginWithOidcPopup } from "./matrix/oidc";

   const loginSso = async () => {
     setError("");
     try {
       const c = await loginWithOidcPopup({
         clientName: "Marcade",
         redirectUri: `${window.location.origin}/callback`,
         clientUri:
           window.location.protocol === "https:" ? window.location.origin : "https://marcade.app",
       });
       setSession(String((await c.userId?.()) ?? ""));
       setClient(c);
     } catch (e) {
       setError(formatLoginError(e));
     }
   };
   ```

   `loginWithOidcPopup` already persists the session and handles store hygiene,
   so no extra `wipeMatrixStores`/`persistSession` calls are needed on this path.

2. **Callback handling at app start.** Serve the SPA at `/callback` (the Vite SPA
   fallback already returns `index.html` for any path), and near the top of `App`
   — before the QR/restore effects run — short-circuit if this load is the popup
   callback:

   ```ts
   import { handleOidcPopupCallback } from "./matrix/oidc";
   if (handleOidcPopupCallback()) return null; // popup posts to opener + closes
   ```

   Everything else (whoami, room list, sync) is identical to the QR/restore path
   once `setClient(c)` runs.

3. **Optional capability gate.** To show the SSO button only when MAS advertises
   OAuth, build a client and check `(await client.homeserverLoginDetails()).supportsOauthLogin()`.
   Not required for datanauten.de (MAS is known-good).

## Open points handed to the Recovery stream (E2EE after non-QR login)

An OIDC/SSO login provisions a **fresh, unverified device with no cross-signing
or key-backup secrets** — unlike QR login, which transfers them over the secure
channel (see `src/matrix/recovery.ts` header). So after `loginWithOidcPopup` /
`completeOidcLogin` succeeds:

- The device is `verification === "unverified"`; E2EE rooms will NOT decrypt
  until the user supplies their recovery key (`recoverWithKey`) or bootstraps
  recovery (`enableRecovery`). This is exactly the flow `recovery.ts` /
  `RecoveryDialog` already implement — the SSO success handler should route into
  it (constant `OIDC_RECOVERY_NOTE` documents this at the call site).
- **`Session` field naming — verify before shipping refresh.** In the 0.17
  bindings the `Session` record field carrying the OIDC token-refresh blob is
  **`oauthData`**, but `login.ts` `persistSession`/`restorePersistedSession`
  currently read/write **`oidcData`** (`PersistedSession.oidcData` →
  `restoreSession({ oidcData })`). If that name is stale, the MAS refresh blob
  will not round-trip through localStorage and silent token refresh after a
  reload will break for SSO sessions. This lives in `login.ts` (owned by the main
  thread) — flagged here, not changed.

## Verification

`npm run typecheck` is green with the new module. No deploys, commits, or e2e
runs were performed (per task scope).
