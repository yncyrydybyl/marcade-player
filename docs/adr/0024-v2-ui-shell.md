# ADR 0024 — v2 UI shell: Home with three circles, app full screen

Status: Accepted (2026-12-25).

## Decision

1. Signed in, the shell has **Home** and the **running app**, nothing else at top
   level. Rooms/Apps/Wishes tabs go.
2. Home = search field (apps *and* rooms) + three rows/sections: **Mine**, **Rooms**
   (grouped by space, collapsible), **Store**. A segmented filter switches to
   *All apps*.
3. An app tile opens the app; its secondary action lists its installations
   ("in 4 rooms") and offers *Install elsewhere* / *Remove*.
4. A running app is full screen with a thin bar: app name, room, room switcher
   (personal apps), back to Home. Desktop may show Home as a side panel.
5. Design tokens follow the store brand ("Living Brackets"); light and dark.

## Consequences

- `App.tsx` (1 771 lines) is replaced by a router + views; state moves into stores
  (session, room index, catalog, installations).
