# QR *and* SSO login, with a mandatory recovery/verification UI

> **Status: Accepted** — supersedes the login scope of [ADR 0008](0008-qr-login-only-no-recovery-ui-in-m1.md).

Supersedes the login-scope half of [ADR 0008](0008-qr-login-only-no-recovery-ui-in-m1.md)
and lifts its "no recovery/verification UI" constraint. QR-code login (MSC4108)
stays as the preferred, zero-friction path; this ADR adds a **non-QR login**
(SSO/OIDC via `src/matrix/oidc.ts`) and the **recovery/verification UI**
(`src/ui/RecoveryDialog.tsx` + `src/matrix/recovery.ts`) that a non-QR login
requires to reach the same end state.

## Context

ADR 0008 shipped QR-only login precisely because a QR grant provisions the new
device over a secure channel: the existing signed-in device transfers
cross-signing and backup secrets, so the Player comes up already cross-signed and
able to decrypt E2EE rooms (ADR 0002) with no key entry. That let M1 drop the
entire recovery/verify screen complex.

The cost of QR-only is a hard prerequisite: the user must *already* have a
signed-in device to scan and grant. For users who don't (a first client on a new
machine, or a homeserver/MAS without MSC4108), there was no way in. Phase 2 adds
SSO/OIDC login to remove that prerequisite.

The catch: a **non-QR login (SSO/password) does NOT transfer any E2EE secrets**.
The new device authenticates fine, but comes up `VerificationState::Unverified`
with no cross-signing or backup key, so **existing encrypted rooms cannot be
decrypted** until the user manually imports their secrets. This is exactly the
recovery/verification step ADR 0008 was able to skip — and it is *not* optional
for the SSO path: without it E2EE (ADR 0002) is silently broken for the user.

The rust-sdk FFI (`Client.encryption()` → `Encryption`) already exposes
everything needed, so no bindings work is required (ADR 0004/0005):

- `verificationState()` / `verificationStateListener()` — is this device
  cross-signed? (`Unknown` | `Verified` | `Unverified`)
- `recoveryState()` / `recoveryStateListener()` — account recovery/secret-storage
  status (`Unknown` | `Enabled` | `Disabled` | `Incomplete`)
- `recover(recoveryKey)` — import cross-signing + backup secrets from Recovery
  using the user's recovery key; marks the device verified and enables backup.
- `enableRecovery(waitForBackupsToUpload, passphrase, progressListener)` →
  returns a freshly generated recovery key — bootstrap recovery for an account
  that has none.
- `backupState()` / `backupExistsOnServer()` — key-backup status.
- `resetIdentity()` → `IdentityResetHandle` — last-resort reset of the crypto
  identity (out of scope for the first cut of the UI; see Consequences).

## Considered Options

- **Keep QR-only (ADR 0008 status quo).** Rejected: blocks every user without a
  pre-existing signed-in device and every MSC4108-incapable server. Phase 2's
  goal is precisely to reach those users.
- **Add SSO login but no recovery UI.** Rejected: an SSO session that cannot
  decrypt rooms and offers no path to fix it is a broken E2EE experience — worse
  than not offering SSO, because it looks logged-in but shows only
  undecryptable messages.
- **Add SSO login *and* a recovery/verification UI (chosen).** After a non-QR
  login the app shows `RecoveryDialog`, which reports verification status and
  takes the user's recovery key to `recover()`. QR logins keep transferring
  secrets automatically and never show the dialog.
- **Interactive device-to-device verification (emoji/SAS) instead of a recovery
  key.** Deferred: the FFI supports it, but it again requires a second online
  device — the same prerequisite SSO exists to avoid. Recovery-key entry works
  with nothing but the key, so it is the primary path; SAS can be added later.

## Decision

1. Login is **QR *or* SSO**. QR (ADR 0008) remains preferred and, on success,
   still needs no recovery UI.
2. After a **non-QR** login, the app MUST present `RecoveryDialog` whenever the
   device is not already `Verified`, and let the user import secrets via their
   recovery key before treating the session as usable for E2EE rooms.
3. All encryption-FFI access goes through `src/matrix/recovery.ts` (narrow,
   string-typed surface), mirroring the `ffi.ts` facade convention (ADR 0004).

## Consequences

- E2EE (ADR 0002) is preserved on the SSO path, but now depends on the user
  possessing their recovery key. A user with neither an existing device (QR) nor
  a recovery key cannot decrypt history; `enableRecovery`/`resetIdentity` exist
  as escape hatches but resetting identity abandons old history.
- The recovery UI is a real surface to maintain and test (status display, key
  entry, error handling, listener teardown) — the complexity ADR 0008 deferred
  is now in scope, scoped down to recovery-key entry (not the full aurora
  SetupRecovery/SaveRecoveryKey/ConfirmIdentity/ResetIdentity complex).
- Identity **reset** stays out of scope. Interactive **SAS verification**
  ("verify with another device") shipped in a later cut: `src/matrix/
  verification.ts` (state machine over the FFI `SessionVerificationController`,
  hardened against known rust-sdk 0.18 issues) + `src/ui/VerifyDeviceDialog.tsx`;
  the recovery dialog offers it when `hasDevicesToVerifyAgainst()` is true, and
  incoming own-device requests are surfaced app-wide (foreign senders are
  dropped). Recovery unlock uses `recoverAndFixBackup` and a split error
  taxonomy (wrong-key / import / network). E2E: `supertest/recovery-e2e.mjs`.
- `RecoveryDialog` is presentational: it takes `client` + callbacks and owns no
  app state, so the login orchestrator (App/oidc) decides when to mount it. See
  `docs/recovery-integration-notes.md`.
- **Amendment (2026-09-29, issue #15) — emoji first, and "verified" ≠ "can
  decrypt".** After a non-QR login the app now opens the SAS dialog directly
  when `hasDevicesToVerifyAgainst()` is true (banner button, Settings entry and
  a "keys pending" fallback to the recovery key exist as well). Being
  cross-signed does not by itself make history readable: the megolm backup key
  is gossiped by the verified device afterwards (`request_missing_secrets` →
  `m.secret.request`/`m.secret.send` → `Backups::maybe_enable_backups`). The
  verification service therefore waits (bounded, 30 s) for
  `BackupState::Enabled` after `verified` and reports `keys-ready` or
  `keys-pending`; `recovery.ts` exposes `waitForBackupEnabled`,
  `onBackupChange` and `isDeviceFullyProvisioned`. `buildClient` sets
  `backupDownloadStrategy(AfterDecryptionFailure)` explicitly (Element X's
  choice; `OneShot` is unpaginated and unusable for large accounts): room keys
  are fetched from the backup per session on decryption failure. The FFI has
  no way to re-request gossiped secrets, so a lost round-trip is recovered via
  the recovery key.
