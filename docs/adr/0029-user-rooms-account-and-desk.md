# ADR 0029 — Two private rooms per user: Account (with the store), Desk (with a publisher)

Status: Accepted (2026-12-25). Spec §6.

## Decision

1. **Account room** — user ↔ store bot, one per (user, store). The user's configuration
   at that store: favourites, settings (user-written), subscriptions with the rooms they
   grant, wallet (bot-written). Created **by the bot**, so the user can't raise their own
   power level. Lives in a private *My <store>* space whose children mirror favourites.
2. **Desk room** — user ↔ publisher bot, one per (user, publisher), not per app. Private
   reviews, feedback, support for all of that publisher's apps; each message names its app.
3. Requests that change money or access go as `store.marcade.request` and are answered by
   a receipt (`store.marcade.tx`), as in `marcade-on-matrix/CONCEPT.md` §6.
4. Marcade finds both rooms by their marker state (`store.marcade.user_room`,
   `store.marcade.desk`), never by alias.

## Consequences

- When the store is also the publisher (marcade.store apps), one bot serves both rooms.
- State in these rooms is visible to the servers involved (state is never E2EE):
  keep them to two members.
