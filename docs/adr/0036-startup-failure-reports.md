# ADR 0036 — Startup failures report themselves

Status: Accepted (2026-12-26). Built: rageshake server (live), startup report (PR).

## Context

Nadine's iPad mini (Chrome, i.e. WebKit) shows "Marcade could not start" (the startup
fallback in `index.html`, added for the white-page bug). The box tells *her* why, not us:
every failure needed a screenshot sent by hand. Old WebKit builds (Safari 14.2–16.4) start
Marcade fine on Linux, so the cause is device-specific and we cannot reproduce it.

## Decision

1. **A rageshake server collects reports.** The matrix-org `rageshake` server runs in
   namespace `marcade` (`deploy/rageshake/`). Only `POST /api/submit` is public, at
   `https://marcade.app/_rageshake/api/submit`. The listing (`/api/listing/`) is not
   routed: it is read with `oc port-forward` (`deploy/rageshake/README.md`). Only app
   name `marcade` is accepted.
2. **The startup fallback sends one report when it shows.** Fields: `app=marcade`,
   `version` (build commit), `label=startup`, `user_agent`, the error message and stack,
   the errors seen before, the page origin and first path segment, screen size,
   `WebAssembly` present or not, and the resource timings of the scripts, the WASM and
   the CSS (name, duration, size). One report per page load, sent with a plain XHR
   multipart form (no CORS preflight). The box says that a report was sent.
3. **Nothing personal.** No Matrix ID, no room id, no query or hash, no tokens, no
   local storage. The user agent and screen size are the only device data.

## Consequences

- Failures on devices we do not have show up in the listing with the device's own error.
- Reports are kept on a PVC; nothing deletes them yet.

## Done when

- A forced startup failure on next.marcade.app produces a report in the listing with
  `label: startup`, the error text and the user agent.

## Known gaps

- Only startup failures are reported; errors after the app has rendered are not.
- No retention job yet (rageshake ships `scripts/cleanup.py`).

## Learnings

- 2026-12-26: Safari 14.2, 15.0, 15.4, 16.0 and 16.4 (Playwright WebKit builds) all start next.marcade.app; the iPad failure is not plain WebKit age. The WASM code section is 37 MB (opt-level 3, no LTO).
- 2026-12-26: The public `/_rageshake/api/listing/` path falls through to the Player's SPA, so the listing really is private; only the submit path is routed (rewrite-target).
