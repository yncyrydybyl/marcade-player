# ADR 0019 — A room index of our own, fed by the RoomListService

Status: Accepted (2026-12-25). Replaces the `/joined_rooms` scan and the localStorage
cache (`src/tabs/roomsCache.ts`).

## Decision

1. Source of truth is the rust-sdk **`RoomListService`** (simplified sliding sync).
   Its `DEFAULT_REQUIRED_STATE` already carries power levels, space parent/child,
   encryption, join rules, avatar, alias. The missing widget state
   (**`im.vector.modular.widgets`, `m.widget`, `io.element.widgets.layout`**) comes from
   `RoomListService::sync_extra_state_for_all_rooms` of `matrix-sdk-uniffi-js`
   (ADR 0014 amendment): a second list on the same connection, no SDK patch, no
   per-room fetches.
2. Marcade keeps a **Room Index**: a flat, in-memory array of rows
   `{id, name, alias, avatar, spaceIds, isDm, isSpace, encrypted, members,
   lastActivity, canInstall, appIds[], searchKey}`, updated from room-list diffs.
3. The index is snapshotted per user to **IndexedDB** (not localStorage) and loaded
   before the client is ready: first paint from snapshot, then live diffs.
4. Filtering and ranking run in TS on that array (prefix/fuzzy on `searchKey`,
   facet bitmasks). The SDK's own filters are not used for the selector: they don't
   know apps or "can install".

## Budgets (tested)

- Snapshot → rows on screen: ≤ 300 ms for 5 000 rooms.
- Keystroke → filtered list: ≤ 16 ms for 5 000 rooms (one frame).

## Consequences

- No SDK patch; widget content in the snapshot is trimmed to
  `{id, url, name, type}`.
- Snapshot is account data on disk: wiped on logout and user mismatch, as today.

## Learning (2026-12-25)

The WG (clinic 2026-12-22) wants sync limited to rooms matching a filter on room state or
space, e.g. "only rooms with a whiteboard". That is the sliding-sync shape our index
fakes client-side today. If it reaches sliding sync, the Room Index can drop
`sync_extra_state_for_all_rooms`.
