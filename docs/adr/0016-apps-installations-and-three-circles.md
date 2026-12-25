# ADR 0016 — Apps vs. installations, in three circles: Mine, Rooms, Store

Status: Accepted (2026-12-25).

## Decision

1. An **App** is an identity (catalog id, e.g. `de.minagawa.pdf-viewer`). An
   **Installation** is one widget entry that points at an App: in account data, in a
   room, or in a space. One App, many Installations.
2. App identity of an installation = catalog match on its URL
   (`https://<store>/apps/<id>/<version|latest>/…`); unmatched URLs are their own
   *unlisted* App keyed by origin+path.
3. The UI groups apps by distance from the user, in **three circles**:
   - **Mine** — personal apps (ADR 0017): account apps (`m.widgets`) and built-in
     apps. No room state; only I see the app; it works on any room I pick.
   - **Rooms** — room apps (WG: *Room App*), installed in rooms and spaces I'm in. Shown per App with the count
     and list of places, groupable by space.
   - **Store** — everything a configured store offers (ADR 0018).
   **All apps** is the union, deduplicated by App identity, each tile badged with the
   circles it is in.
4. Installing moves an App inwards: Store → Rooms (a room or a space) or → Mine.
5. App identity matches MSC4411's rule "widgets with the same url are of the same
   application type", refined by the catalog's version-independent prefix.

## Consequences

- Home is app-centric, not room-centric: the question "where is my whiteboard?" is
  answered by one tile listing its rooms.
- Diagram: `docs/v2/app-circles.svg`.

## Amendment (2026-12-25): one identity rule; UI names

Replaces §2. Raised by `docs/v2/ux/UX-CONCEPTS.md` §14.

1. **App identity**, first match wins:
   - the app space room id, when the installation or its catalog entry names one
     (ADR 0026);
   - the catalog's version-independent URL prefix;
   - origin + path (an *unlisted* App).

   `mxc` and `room` sources (ADR 0032) always carry a space id.
2. UI strings: **Just me** (Mine), **Shared** (Rooms), **Store**, **All**. The ADR terms
   stay. *All* is a filter, not a fourth circle.
