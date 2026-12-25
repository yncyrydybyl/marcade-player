# ADR 0023 — Sign-in and verification optimised for arriving by link

Status: Accepted (2026-12-25). Amends ADR 0012.

## Decision

1. The device decides the first offer: **desktop** → QR (scan with your phone);
   **phone** → "Sign in with <homeserver>" (SSO), since a phone can't scan its own
   screen. Both remain available.
2. The homeserver is pre-filled from the link (`/r/!x:server` → `server`) before the
   bundled list (ADR 0012 amendment).
3. After SSO the unlock step offers **emoji verification first**, recovery key second,
   then resumes the link target (ADR 0021).
4. Unencrypted target room → skip the unlock step entirely; offer it later.

## Consequences

- A linked app in an unencrypted room needs exactly one sign-in, nothing else.
