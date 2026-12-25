# ADR 0035 — Guest accounts: one tap in, and they stay home

Status: Accepted (2026-12-25). Part 1 (homeserver rule) built; parts 2–4 to build.

## Context

People without a Matrix account who open a shared app link (ADR 0021) hit a sign-in
screen. `marcade.app` has open registration off. The cabinet provisioner
(`marcade-cabinet`, live at `marcade.app/_cabinet`) already creates throwaway accounts
for the Android games: no password, no captcha; proof-of-work, rate limits, upgrade to
password or e-mail later. Matrix's own guest accounts are not an option: MAS does not
support them and they have no E2EE story (provisioner spec § 2).

Guests must not become a way to roam the federation (spam, joining other servers' rooms).

## Decision

1. **Guests stay home.** A guest account is a `marcade.app` account whose Synapse
   `user_type` is `io.marcade.guest`. Only server admins can set or clear `user_type`.
   The Synapse module `guests_stay_home` (`marcade-cabinet/homeserver/ess/modules/`)
   refuses, for guests only:
   - joining a room that was not created on `marcade.app` (the check runs before any
     remote join; a room the server does not know counts as remote);
   - inviting users of other servers, and 3PID invites;
   - invites from other servers to a guest.

   People from other servers may join the rooms guests are in, so the room host (e.g.
   `@yan:datanauten.de`) sees guests' events. "Stay home" limits where guests can go,
   not who can meet them.
2. **Guest-friendly rooms live on `marcade.app`.** "Share with guests" asks the
   provisioner's bot `@_cabinet:marcade.app` to create the room, make the sharer admin
   and install the app. Rooms on other servers stay closed to guests.
3. **Joining as a guest is one tap and a name.** A signed-out visitor of
   `/r/<room>/<app>` sees "Join as guest" first. Marcade suggests a playful name
   (adjective + animal + emoji, 🎲 to reroll). Meanwhile the browser creates a
   non-extractable WebCrypto P-256 install key and solves the provisioner's
   proof-of-work in a worker. Then `/v1/provision` with game `marcade` (namespace
   `guest`, user ids `@guest_<id>:marcade.app`) → session → join → open the app.
   Browsers have no attestation, so they get the provisioner's higher PoW (+4 bits).
4. **Keeping the account** ("Keep this account?" banner): password or e-mail via the
   provisioner's upgrade endpoints. Keeping clears `user_type`, so the account then
   federates like any other. Guests nobody keeps are removed by the provisioner's
   lifecycle (spec § 9).

## Consequences

- Provisioner: CORS for the Player hosts, a `marcade` game entry, a web install-key
  variant (no attestation), `user_type` set on provision and cleared on upgrade, and the
  "create guest room" endpoint for the bot.
- Marcade: guest flow, name roller, keep banner; ShareDialog offers "Share with guests".
- Homeserver: deploy with `-f guests-stay-home.yaml` and the module ConfigMap (see that
  file's header).

## Done when

- A guest's join to a room created elsewhere fails with 403, a join to a `marcade.app`
  room succeeds, an invite of a remote user fails — module unit tests
  (`test_guests_stay_home.py`) and a live check on `marcade.app`.
- A signed-out phone opens a shared link, taps "Join as guest", and is in the app in
  under 10 s (e2e, to write).

## Known gaps

- Knocks have no Synapse spam-checker callback: a guest can still knock on a remote
  room. Acceptable for now (a knock only shows a request).
