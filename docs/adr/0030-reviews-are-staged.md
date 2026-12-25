# ADR 0030 — Reviews are staged: private → audience → public

Status: Accepted (2026-12-25). Spec §7.

## Decision

1. A review is an `m.room.message` with a `store.marcade.review` mixin
   `{app, rating 1–5, version?, audience?, visibility, anonymous?}`.
2. It is **written into the Desk room** (visibility `private`): only user and publisher see it.
3. The user picks where it may go: `private`, `audience:<id>`, or `public`. The publisher
   bot (after moderation) **promotes** it: reposts it into the audience or public
   `reviews` room with `promoted_from: {room, event}` and the author, or "anonymous".
4. Audience reviews rooms have `events_default: 50`: only the bot posts, so members read
   reviews without seeing each other; public `reviews` rooms may also accept direct
   posts (`events_default: 0`), per publisher choice.
5. Ratings shown are aggregated per (audience, app): last rating per author counts.

## Consequences

- Teachers and pupils can review the same app without seeing each other's reviews.
- A promoted review is authored by the bot; outsiders can't verify the original
  (SPEC §10 S1; corrected 2026-12-25, was "S3").
- v2.0 ships direct posts to public `reviews` rooms; staging needs the bot (v2.1).
