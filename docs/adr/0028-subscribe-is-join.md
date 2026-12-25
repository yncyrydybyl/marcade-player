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
