# ADR 0022 — An app link opens the app before the full sync

Status: Accepted (2026-12-25).

## Decision

1. Boot for `/r/<room>/<widgetId>`: restore session → subscribe to **that room only**
   (`subscribeToRooms`) → render the widget → then start the room list. The full
   room list never blocks a linked app.
2. Each app link is installable to the home screen (PWA): a per-link manifest with
   `start_url` = the link, the app's icon and name. Opens standalone, no chrome.
3. Budgets (warm session, Chrome, mid-range phone): link → widget iframe requested
   ≤ 1.5 s; cold sign-in excluded.

## Consequences

- WASM and the host driver are cached by a service worker (no COOP/COEP; ADR 0004
  note on single-threaded WASM stays).
- iOS home-screen apps get their own storage: they need one sign-in of their own;
  the UI says so.
