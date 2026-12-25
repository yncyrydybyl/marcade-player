# License: Business Source License decaying to AGPL-3.0

The Player's first-party code is licensed under the **Business Source License 1.1**
with **AGPL-3.0** as the Change License: source-available with a use restriction
during a fuse period, after which each release converts to AGPL-3.0. (Not legal
advice.)

## Feasibility (verified)

BSL 1.1 requires the Change License to be "GPL Version 2.0 or any later version, or
a license compatible with GPL Version 2.0 or a later version." AGPLv3 is compatible
with GPLv3 (a "later version"), so AGPLv3 is a valid BSL Change License; BSL also
lets the licensor name it explicitly.

## Key consequence: clean-room still required

Choosing AGPL as the *decay target* does NOT let us copy `aurora`'s AGPL widget
pump. During the fuse the code is under BSL *with a use restriction*, and AGPL
forbids such added restrictions — AGPL-in-BSL is a violation regardless of the decay
target. The conflict is present-tense, not in N years. ADR 0009 (clean-room) stands.

## Other consequences

- Third-party widgets are *loaded, not linked* (ADR 0009), so the Player's eventual
  AGPL does not force third-party widget authors under AGPL. Good for the ecosystem.
- App-library templates that people *copy* to build their own apps inherit BSL→AGPL.
  Accepted as keeping the commons copyleft.
- Aligns with the Element house style (aurora / Element X are AGPL-or-commercial);
  the forked matrix-rust-sdk stays Apache-2.0 (ADR 0005), kept physically separate.

## Additional Use Grant: non-production use only

During the fuse, only **non-production use** is permitted (MariaDB-original style):
testing, development, evaluation. Any production deployment is disallowed until a
release decays to AGPL-3.0. Chosen deliberately for maximum early protection, with
openness arriving via the timer.

Known tension (accepted): this conflicts with the "fallback for many users" goal —
third parties (self-hosters, communities) cannot run the Player in production during
the fuse, because running a fallback *is* production. The AGPL decay is what later
unlocks that use.

## Change Date / fuse length: 4 years

Each release's restriction period is **4 years** (BSL default), after which that
release converts to AGPL-3.0. Combined with non-production-only use above, this is
the maximally protective BSL configuration: a long head start, openness arriving
release-by-release on the 4-year timer.

## Fully specified

BSL 1.1 · Additional Use Grant = non-production use only · Change Date = release
date + 4 years · Change License = AGPL-3.0.

## Amendment (2026-12-25): fuse of 2 years; the repository is public

Replaces "Change Date / fuse length: 4 years". The rest stands (BSL 1.1, non-production
only, change to AGPL-3.0).

1. **Change Date = release date + 2 years.** Openness comes sooner. That matters
   because Marcade is the reference implementation for a WG draft (ADR 0031), and
   others should soon be able to run what they read.
2. **The repository is public**, so its source can be read from day one. BSL already
   intended that ("source-available"); a private repo was stricter than the licence.
3. Versions released before this amendment were never public, so they first become
   available under the new terms. Their Change Date is 2 years from that date.
