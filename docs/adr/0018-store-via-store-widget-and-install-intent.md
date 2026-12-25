# ADR 0018 — The store is the Marcade Store widget; installs go through an intent

Status: Accepted (2026-12-25).

## Decision

1. Browsing the store inside Marcade **is the Marcade Store widget**, hosted as a
   first-party widget (auto-approved by URL prefix), not a second store UI.
2. When the widget runs **outside a room** (Store circle, store link), its
   "Add" button sends **`io.marcade.install`** `{ appId, version, url, name }`.
   Marcade answers by opening the install sheet: target = *Mine*, a room, or a space
   (room selector, ADR 0020), then writes the installation itself.
3. Inside a room the store widget keeps its own in-room behaviour (writes state).
4. For naming, icons and update checks Marcade fetches each configured store's
   **catalog index** (`/apps.json`), cached with stale-while-revalidate.
   Stores are a list in runtime config; `marcade.store` is the default.

## Consequences

- The store widget needs a small release adding the intent (fallback when the host
  doesn't answer: today's behaviour).
- Other stores plug in by publishing the same `apps.json` shape.

## Amendment (2026-12-25): `catalog.json`; the app page is native

Replaces §1 and §4. Raised by `docs/v2/ux/UX-CONCEPTS.md` §14.

1. The catalog index is **`catalog.json`** (ADR 0026, SPEC §4); `apps.json` is read
   only as a fallback while marcade.store still publishes it.
2. **The app page is Marcade's own screen**, rendered from the catalog and the app
   space. It is what `/a/…` links and Store tiles open. The store widget remains for
   browsing a store's whole catalog, and for in-room use (§3).
3. The install sheet preselects the target from context: the room of a `/r/` link, else
   the last used target. After installing, Undo stays available for 10 s.
