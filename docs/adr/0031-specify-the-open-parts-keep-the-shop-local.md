# ADR 0031 — Standardise what clients share; keep the shop store-specific

Status: Accepted (2026-12-25). Spec §9.

## Decision

1. Marcade is the **reference implementation** of a WG draft (`docs/store/SPEC.md`),
   built the simplest way that works, then proposed as MSCs.
2. **Candidates for the spec** (any client, store, widget must agree): the app metadata
   event, room roles in app spaces, directories and curator listings, the release event,
   the review mixin, the static `catalog.json` mirror, `matrix:` URIs for apps, and two
   host capabilities for widgets (read a public app/directory space; reach the user's
   Account room).
3. **Stays store-specific** (behind a bot, free to differ per store): payments, wallet,
   subscription plans, request/receipt protocol, review promotion policy.
4. Event types use the unstable prefix **`store.marcade.*`** until an MSC assigns names;
   the spec lists the intended stable names (`m.app`, `m.app.room_role`, …).

## Consequences

- A second store or client can interoperate from the first release by reading the spec.
