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

## Amendment (2026-12-26): failures to open an app report themselves too

A guest on a phone tapped "Play with guests": the room was made, then the app page
waited 30 s and showed "room … not synced within 30000ms". No report: the app had
already started. So:

1. **Opening an app reports its failure** (`label=widget-open`): the error text, the
   widget's display name, the sync state (`syncStatus()`), and whether the account is a
   guest. Room ids, user ids and tokens are scrubbed from every field (`src/report.ts`).
   One report per message per page load.
2. **The sync state is in the error.** "not synced within 30000ms (sync error: …)". A
   sync that cannot start fails at once ("sync could not start: …") instead of after 30 s.

Done when: a forced widget-open failure produces a `widget-open` report with the sync
state and without room or user ids (`src/report.test.ts` covers the scrubbing).

## Learnings

- 2026-12-26: Safari 14.2, 15.0, 15.4, 16.0 and 16.4 (Playwright WebKit builds) all start next.marcade.app; the iPad failure is not plain WebKit age. The WASM code section is 37 MB (opt-level 3, no LTO).
- 2026-12-26: The public `/_rageshake/api/listing/` path falls through to the Player's SPA, so the listing really is private; only the submit path is routed (rewrite-target).
- 2026-12-26: The sync service is now built with `withOfflineMode()` and watched with `state()`; on `error`/`terminated` it is restarted (1 s → 30 s backoff). Before, a sync that stopped on an error stayed stopped, and every later room wait timed out. A new client (another account in the same tab) gets its own service; the old one was module-global.
- 2026-12-26: Root cause of the guest "not synced within 30000ms" (from the Synapse access log of `@guest_dyost4kl`): the last sliding-sync request was at 08:57:11; "Play with guests" at 08:59:48 joined and added the widget, but no sync request followed. Reproduced on production by aborting a single sliding-sync request (Playwright): every later room open timed out. With offline mode + restart the service goes `offline` → `running` within milliseconds, also after five aborts in a row, and the app opens.
- 2026-12-27: First real startup report (iPad mini, iPadOS 27.3.1, Chrome iOS): `SyntaxError: Invalid character '\u001f'`. nginx gzipped the precompressed JS/CSS again (`Content-Encoding: br, gzip`); Chrome decodes stacked encodings, iOS WebKit only one, so the bundle arrived as gzip bytes. Linux WebKit (Playwright) did not show it: its network stack decodes both. Fix: `gzip off` in the precompressed asset locations.
- 2026-12-27: After the nginx fix the iPad ran the JS but showed no styles: the CSS file name had not changed (same content hash), and iOS kept its broken copy, cached as `immutable` for a year. A content change (`--mc-css-generation` in App.css) gives it a new name. Any asset whose hash survives a serving fix needs such a bump.
