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
