# ADR 0021 — Three link shapes are first-class entry points

Status: Accepted (2026-12-25). Extends the deep links of #20/#21/#28.

## Decision

| Link | Lands on |
|---|---|
| `marcade.app/a/<appId>` | Store app → install sheet (Mine / room / space) |
| `marcade.app/r/<roomIdOrAlias>` | Room → its apps + "Add app" (Store filtered) |
| `marcade.app/r/<room>/<widgetId>` | Running app, full screen |

1. matrix.to-style room links and today's `?widget=&room=` keep working (redirect).
2. Sign-in, when needed, happens *inside* the link: the target survives login and
   unlock (ADR 0012) and is resumed afterwards.
3. Joining: a room link for a room I'm not in offers join (or knock) first.

## Consequences

- Routing becomes path-based; nginx serves `index.html` for `/a/*`, `/r/*`.

## Amendment (2026-12-25): unambiguous app links; personal apps in a room

Raised by `docs/v2/ux/UX-CONCEPTS.md` §14.

1. `/a/<appId>` may match several app spaces (ADR 0026 §3). Then it opens a chooser
   showing each publisher. `/a/<!spaceId:server>` (or `#alias`) is always unambiguous;
   share links use this form.
2. `/r/<room>/~<appId>` opens a **personal app** (ADR 0017) in that room's context. The
   `~` marks "not a room widget".
3. Users who can't install in a room get *Use just for me here* and *Ask a moderator*
   instead of *Add app*.
