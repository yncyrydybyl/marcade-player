# ADR 0017 — Personal apps: no room state, run in a room's context

Status: Accepted (2026-12-25). Terms follow the Widgets WG draft taxonomy (Matrix
Conference 2026: *Room App, Account App, Module, Inline App*) and toger5's
"just for the active user" vs. "anyone in the room" split.

## Decision

1. A **personal app** never has a state event in a room. Nobody else in the room sees
   the app. It is a client extension, technically a widget on the Widget API.
2. It runs **in the context of one room at a time**: it reads that room's data and may
   send events into it, within the capabilities granted. *What it posts is visible,
   the app is not.* Example: a PDF signer reads the room's PDFs and posts the signed
   PDF; others see the file, not the signer.
3. Two sources, one behaviour:
   - **Account app** — an entry in account data **`m.widgets`**, the format of the
     `user-account-widgets` Element module (`type: "m.widget"`, `url`, `name`,
     `creatorUserId`; sticker pickers untouched and not listed). Follows the user to
     every device and to Element Web with that module.
   - **Built-in app** — listed in Marcade's runtime config, unknown to the account.
     Marcade offers it as a feature (e.g. "Sign a PDF" on a PDF in a room).
4. Consent for account apps is shared with the Element module: account data
   **`de.datanauten.user_account_widgets`**, keyed by URL. Built-in apps carry their
   approved capabilities in the config.
5. The room is chosen when opening (room selector, ADR 0020) or is the room the user
   is in; switching rooms restarts the app (no cross-room leakage).
6. Never granted to personal apps: writing room widget state
   (`m.widget`, `im.vector.modular.widgets`, layout), so a personal app can't turn
   itself or another app into a room app.
7. Isolation: personal apps never run on Marcade's own origin (the WG marks
   client-wide widgets as risky: third-party JS with the user's session).

## Consequences

- "Mine" in the UI (ADR 0016) = account apps + built-in apps.
- Room-less personal apps (no room at all) stay open: `docs/v2/OPEN-QUESTIONS.md`.
