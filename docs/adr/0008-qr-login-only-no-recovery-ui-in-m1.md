# QR-code login only; no recovery/verification UI in M1

> **Status: Superseded (login scope) by [ADR 0011](0011-qr-plus-sso-with-recovery-ui.md)** (2026-08).
> Login is now QR **or** SSO, and a recovery/verification UI (`src/ui/RecoveryDialog.tsx`
> + `src/matrix/recovery.ts`) exists and is wired into `App.tsx`. The constraints below
> describe the original M1 decision, not current behavior.

The Player's only login method at the start is QR-code login (MSC4108), supported
natively by `matrix-sdk-ffi` (`GeneratedQrLoginProgress` / `GrantQrLoginProgress`).
The Player displays a QR code that an existing, signed-in device (e.g. Element X on
the user's phone) scans and grants. As a consequence, M1 ships **no** recovery or
device-verification UI.

## Why this simplifies M1

QR login rides on OIDC/MAS (consistent with ADR 0003). During the grant, the
existing verified device provisions the Player over a secure channel and transfers
cross-signing and backup secrets. The Player therefore comes up already
cross-signed and able to decrypt encrypted rooms immediately — satisfying E2EE
(ADR 0002) for M1 without any manual key entry. The entire aurora recovery/verify
screen complex (SetupRecovery, SaveRecoveryKey, RecoveryKeyEntry, ConfirmIdentity,
ResetIdentity) is out of scope for M1.

## Constraints / Consequences

- Requires the homeserver/MAS to support MSC4108 QR login — narrows the supported
  server set further than ADR 0003 alone.
- Requires the user to already have a signed-in device to scan and grant. For a
  *fallback* player this is plausible: the user has a (non-widget-capable) client.
- E2EE bootstrap for M1 is exclusively via QR grant from an existing device; there
  is no fallback path (password login, recovery key) if no existing device is
  available. Accepted for M1; revisited later if needed.

## Considered Options

- **QR login only (chosen).** Also removes the recovery UI from M1 scope.
- Password / SSO login + recovery-key entry. Rejected for M1: pulls in the full
  verification/recovery flow that QR login makes unnecessary, and conflicts with the
  OIDC-native direction (ADR 0003).
