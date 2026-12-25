# ADR 0025 — v2 is built beside v1 and switched over at parity

Status: Accepted (2026-12-25).

## Decision

1. v2 lives in the same repo under `src/` with a new entry, deployed to
   **`next.marcade.app`** from `main`; `marcade.app` keeps v1 until the switch gate
   in the release plan passes.
2. Reused as-is from v1: login/QR/SSO/recovery/verification (`src/matrix/*`),
   templating, origin checks. Replaced: driver, pump, room scan, cache, shell.
3. Tests: unit (vitest) + fast e2e on the SDK's in-memory backend + real e2e on the
   local ESS cluster (Synapse + MAS), Chromium and Firefox, plus one mobile viewport.
4. Same-origin data (session, IndexedDB) is **not** shared between the two hosts; v2
   users sign in once.

## Consequences

- Rollback is DNS/route only. v1 is removed one release after the switch.
