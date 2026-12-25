# ADR 0028 — Subscribing is joining; paid rooms are managed by a bot

Status: Accepted (2026-12-25). Spec §5.

## Decision

1. **Subscribe to an app** = join its app space and its public `updates` room. Unsubscribe
   = leave. No extra data.
2. **Paid updates** (`access: paid`): invite-only room; the **store bot** (PL 100) invites
   the user when their `store.marcade.subscription` is `active` and removes them when it
   lapses (`past_due` grace, then kick with reason).
3. **Audience rooms**: joined through the audience's rule (space membership or invite);
   Marcade offers only the rooms the user can join.
4. Releases are posted in every `updates` room of the matching audience/access: one
   `m.notice` + the `store.marcade.release` state (key = version).

## Consequences

- Any Matrix client can "subscribe" (it's a join); only the paid flow needs the bot.
- Removed members keep what they already saw; E2EE paid rooms rotate keys on leave.

## Amendment (2026-12-25): following is not membership; paid updates are per customer

Replaces §1 and §2. Source: Widget Clinic 2026-12-22. A shared updates room shows every
member who uses the app.

1. **Following an app** = reading its app space and public `updates` room **without
   joining** (`world_readable` + peek, or `/hierarchy` and `/messages` as a guest).
   Following is recorded only in the user's own account data
   (`io.marcade.following`). Joining stays possible (to post or talk) but is never
   needed to get updates.
2. If the server can't peek (SPEC S2), Marcade polls the public room over the
   client-server API, or falls back to `catalog.json` releases. It never joins
   silently.
3. **Paid updates** go into a **1:1 room between the publisher's bot and each customer**
   (the Desk room, ADR 0029), not a shared paid room. The seller already knows its
   customers; customers don't learn about each other. Lapsing ends deliveries; the bot
   doesn't need to kick anyone.
4. Updates rooms are therefore unencrypted and public, or 1:1 and encrypted. There is no
   room in between.

## Learning (2026-12-25)

Peeking is in the spec, but over federation it is barely implemented (WG recollection;
to verify in S2).
