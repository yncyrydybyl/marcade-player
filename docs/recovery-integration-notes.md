# Recovery/verification UI — integration notes

Companion to [ADR 0011](adr/0011-qr-plus-sso-with-recovery-ui.md). How the
recovery dialog wires into the app after the SSO login lands. These files are
self-contained and add no new app state; the SSO agent (owner of `App.tsx` /
`oidc.ts`) decides *when* to mount the dialog.

## New files & exports

- `src/matrix/recovery.ts` — FFI wrapper (the only module touching
  `Encryption`). Exports:
  - `getEncryption(client): EncryptionApi`
  - `readEncryptionStatus(enc): EncryptionStatus` — `{ verification, recovery, backup }` as strings
  - `isDeviceUsable(status): boolean` — true when `verification === "verified"`
  - `recoverWithKey(enc, recoveryKey, signal?): Promise<void>` — wraps `Encryption.recover`
  - `enableRecovery(enc, onPhase?, passphrase?, signal?): Promise<string>` — bootstrap recovery, returns a new recovery key
  - `backupExistsOnServer(enc, signal?): Promise<boolean>`
  - `onVerificationChange(enc, cb): TaskHandle`, `onRecoveryChange(enc, cb): TaskHandle` — call `.cancel()` on teardown
  - Types: `VerificationStatus`, `RecoveryStatus`, `BackupStatus`, `EncryptionStatus`, `EnableRecoveryPhase`, `EncryptionApi`, `TaskHandle`
- `src/ui/RecoveryDialog.tsx` — presentational React dialog. Exports:
  - `RecoveryDialog` (component)
  - `RecoveryDialogProps` — `{ client: unknown; onVerified: () => void; onSkip?: () => void }`

## When / where to show the dialog

Show it **only after a non-QR (SSO/OIDC) login**, and **only** when the device
is not already verified. QR logins (ADR 0008) transfer secrets automatically and
must NOT show it.

Suggested wiring in the login orchestrator (App.tsx), owned by the SSO agent:

1. After the OIDC login completes and the client is built + `persistSession`ed
   (mirroring the QR success path), read the status once:
   ```ts
   import { getEncryption, readEncryptionStatus, isDeviceUsable } from "./matrix/recovery";
   const status = readEncryptionStatus(getEncryption(client));
   const needsRecovery = !isDeviceUsable(status); // verification !== "verified"
   ```
2. If `needsRecovery`, gate the app behind the dialog:
   ```tsx
   {needsRecovery && (
     <RecoveryDialog
       client={client}
       onVerified={() => setNeedsRecovery(false)}
       onSkip={() => setNeedsRecovery(false)} // omit onSkip to make recovery mandatory
     />
   )}
   ```
   The dialog itself re-reads status on mount and subscribes to
   `verificationStateListener`, so it self-dismisses via `onVerified` if the
   device turns out already verified (e.g. a race with background E2EE init).
3. The QR path stays untouched — do not mount the dialog there.

The component is a fixed-overlay modal (`z-index: 20`, above the widget overlay
at `10`); it reuses the existing `mc-card` / `mc-btn` / `mc-status` styles from
`App.css` and adds one class, `.mc-recovery-input` (inline-styled fallback is
already applied, so no CSS change is strictly required).

## Test hooks (data-testid)

`recovery-dialog`, `recovery-status` (+ `data-verification`), `recovery-key-input`,
`recovery-submit`, `recovery-error`, `recovery-skip`, `recovery-done`,
`recovery-continue`.

## Open points

- **Where SSO login result surfaces.** These notes assume the OIDC flow yields
  the same authenticated `client` the QR flow does and that App gates rendering
  on a `needsRecovery` flag. The SSO agent owns the exact call site.
- **Skip semantics.** `onSkip` currently just dismisses; product needs to decide
  whether skipping is allowed at all, and whether to re-prompt on the next room
  open. Omit `onSkip` to make recovery mandatory.
- **Bootstrap path (`enableRecovery`) is wrapped but not surfaced in the UI.**
  The first cut only does recovery-key *entry* (`recover`). If a user has an
  account with `recovery === "disabled"` (no recovery ever set up), decide
  whether to offer in-dialog bootstrap and how to make them save the returned key.
- **Identity reset / SAS verification** are out of scope (ADR 0011); add to
  `recovery.ts` + dialog later if needed.
- **`recover()` error taxonomy.** The FFI surfaces a wrong/malformed key as an
  opaque error; the dialog shows the raw message with a hint. If the bindings
  later expose typed recovery errors, refine `recoveryErrorMessage`.
- **CSS.** `.mc-recovery-input` is referenced but relies on the inline-style
  fallback; add a matching rule to `App.css` if a non-inline style is preferred
  (App.css is owned outside this change set).

## Update 2026-09-01

The open points above are resolved:

- `recover()` → **`recoverAndFixBackup()`** (Element-X parity; repairs an
  inconsistent backup key instead of failing after cross-signing import).
- Error taxonomy: `classifyRecoveryError` splits `RecoveryError` by variant tag
  (`SecretStorage` = wrong key, `Import` = key correct but stored secret
  damaged, `Client` = network) and surfaces the `.inner` detail (capped).
  `Import`-with-verified-device counts as success.
- The dialog waits for `waitForE2eeInitializationTasks` before reading state,
  waits bounded (20 s) for the verified flip after a successful recover, and
  reports the "key accepted but secrets missing" case (#4859) explicitly.
- SAS ("verify with another device") implemented — see ADR 0011 consequences.
- Security review applied: `#restore` is build-gated (`VITE_E2E=1`/dev only),
  incoming verification requests from other users are dropped, incoming
  prompts never displace an open crypto dialog, deep-link widget installs
  require a confirmation card, format hints never echo typed characters.
- E2E regression suite: `~/projects/marcade/supertest/recovery-e2e.mjs`
  (Element bootstraps a real recovery key → Marcade unlocks; SAS
  Marcade ⇄ Element with emoji-equality assertion). Needs a
  `VITE_E2E=1 npm run build` for the preview server.


## 2026-09-29 update (issue #15)

- SAS is now the primary path after a non-QR login: `App.tsx` opens
  `VerifyDeviceDialog` once per client when the banner is up and
  `hasDevicesToVerifyAgainst()` resolves true; the banner shows
  `verify-open` (primary) + `recovery-open` ("Use recovery key"); Settings has
  `settings-verify-device` / `settings-verify-recovery`.
- The `verified` phase carries a detail: `KEYS_READY` (backup enabled ⇒ the
  backup key arrived) or `KEYS_PENDING` (30 s timeout). `verify-done` renders
  `data-keys="ready|pending"`; the pending branch offers `verify-use-recovery`
  (→ `onUseRecoveryKey`, mounts `RecoveryDialog`) and `verify-continue`
  ("Continue anyway").
- New helpers in `recovery.ts`: `waitForBackupEnabled(enc, ms)`,
  `onBackupChange(enc, cb)`, `isDeviceFullyProvisioned(status)`.
- `buildClient` pins `backupDownloadStrategy(AfterDecryptionFailure)`.
- Still open: no FFI to re-request gossiped secrets
  (`OlmMachine::query_missing_secrets_from_other_sessions` is not exposed);
  `supertest/recovery-e2e.mjs` phase 3 should additionally assert
  `verify-done[data-keys="ready"]` and a decrypted message.
- 2026-09-29, ADR 0012: the recovery banner is gone. An unverified SSO/restored
  session lands on `UnlockScreen` (`unlock-recovery` → `RecoveryDialog`,
  `unlock-verify` → `VerifyDeviceDialog`, `unlock-skip` = the old "Later") before
  the workspace; Settings keeps both entries.
