# ADR 0012 — The sign-in flow is the whole page; two ways in, one unlock step

Status: Accepted (2026-09-29). Extends ADR 0011 (QR + SSO with recovery UI) and
its 2026-09-29 amendment (emoji verification first, "verified" ≠ "can decrypt").
Related issues: #10, #11, #15.

## Context

Marcade does nothing without a signed-in Matrix session — there are no rooms
to list and no widgets to host. Until now the workspace shell (tabs, cards)
rendered anyway, with a login card tucked into the Rooms tab that offered two
buttons and a homeserver field with no explanation of what either implies.
Users could not tell that:

- the QR path is complete on its own (Element X hands over the encryption
  keys), while
- the SSO path signs the device in **without** keys and needs a second step
  (recovery key, or an emoji verification with another device) before any
  encrypted room is readable.

## Decision

1. **No session → the sign-in flow is the page.** `App.tsx` returns
   `SignInScreen` (or a "Restoring your session…" card) whenever there is no
   client. Tabs and workspace cards exist only once a client exists.
2. **Two explicit options on the first step.** "Scan a QR code with your
   phone" (recommended; starts immediately against the configured homeserver,
   which can be changed from a link on the QR step — changing restarts the QR)
   and "Sign in with your homeserver" (homeserver field with `.well-known`
   discovery, then SSO in a pop-up). Each option says what it entails.
3. **SSO gets an unlock step before the workspace.** When the signed-in
   device is unverified (`showRecovery`, not dismissed for this device),
   `App.tsx` returns `UnlockScreen`: "I have my recovery key" →
   `RecoveryDialog`; "I don't have a recovery key — verify with emojis" →
   `VerifyDeviceDialog` (enabled when `hasDevicesToVerifyAgainst()`); and a
   de-emphasised "Skip for now" that keeps today's per-device dismissal. The
   workspace's recovery banner is gone; Settings keeps both entries.
4. **QR attempts are cancellable.** `startQrLogin` already takes an
   `AbortSignal` for the 45 s renewal; "back" and "use this server" abort the
   pending `generate()` on the user's behalf and reset the QR UI without an
   error.

## Consequences

- `src/ui/SignInScreen.tsx` and `src/ui/UnlockScreen.tsx` are presentational;
  all state and FFI calls remain in `App.tsx`.
- Test ids kept: `login-card`, `qr-login`, `sso-login`, `qr-phase`,
  `qr-ready`, `qr-image`, `check-code-*`, `user-code`, `homeserver-input`,
  `homeserver-status`, `bindings-status`, `restoring`. New: `signin-back`,
  `sso-continue`, `qr-change-homeserver`, `qr-restart`, `qr-homeserver`,
  `unlock-screen`, `unlock-recovery`, `unlock-verify`, `unlock-skip`,
  `unlock-signout`.
- E2E specs that used the tab bar before signing in (`ui-shot`) now enter via
  the `#restore` fixture.
- The homeserver field is no longer on the first step; the QR path uses the
  configured default unless changed. On a stock Synapse the rendezvous created
  there lives 60 s (ADR 0011 amendment, #11), which the 45 s renewal covers.

## Amendment (2026-11-15, #10): any homeserver, type-ahead, resolved first

- The homeserver field offers completions as you type: a bundled, ranked list
  of public server names (`src/ui/homeservers.ts`), prefix matches first, with
  ↑/↓/Enter/Esc. It is a snapshot shipped with the Player and never fetched at
  runtime. Until marcade-matrix-domains publishes `domains.json` it is that
  project's `data/seed.json`, whose order is the ranking (no source publishes
  per-server user counts; the project ranks by a popularity proxy).
- The typed or picked server is looked up 700 ms after typing stops, so the
  card shows the resolved client-API URL, or an inline error, before the user
  commits. The lookup on blur stays as the fallback.
- The list floats over the content below it: a line appearing under the field
  used to move "Continue" between mousedown and mouseup.
- Verification-first after a non-QR login is unchanged from the unlock step
  above (emoji comparison as the primary action, recovery key secondary).
- New test id: `server-suggestions`. The field keeps `homeserver-input` and
  `homeserver-status`.
