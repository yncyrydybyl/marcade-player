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

## Amendment (2026-12-25): one bundle, chosen by host name; preview before V0

1. v1 and v2 ship in **one bundle**. `main.tsx` picks v2 on any `next.*` host, or locally
   with `VITE_MARCADE_V2=1`. The same Deployment serves both; `next.*` is one more Route.
   That is simpler than a second entry and image, and rollback is still route-only.
2. v2 starts as a **workspace inside the v1 session shell**: sign-in, unlock,
   verification, tab lock and the widget view are shared. v2 replaces the tabs with Home,
   the app page and the room page (`src/v2/`).
3. Hosts: `next.marcade.app` (once DNS points at the cluster, 49.12.21.123) and
   `next.marcade.datanauten.de` (served by the `*.datanauten.de` wildcard today).
