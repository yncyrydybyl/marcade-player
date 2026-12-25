# ADR 0035 — Guest accounts: one tap in, and they stay home

Status: Accepted (2026-12-25). Built: homeserver rule (live), provisioner, Marcade flow (to deploy).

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
2. **Guest-friendly rooms live on `marcade.app`.** "Play with guests" on the app page
   asks the provisioner (`POST /v1/guest-rooms`, sharer proven by a Matrix OpenID token)
   to have the Cabinet bot `@cabinet:marcade.app` create the room (public join rule, not
   in the directory) and give the sharer power level 100. The sharer then joins and adds
   the app. Rooms on other servers stay closed to guests.
3. **Joining as a guest is one tap and a name.** A signed-out visitor of
   `/r/<room>/<app>` sees "Join as guest" first. Marcade suggests a playful name
   (adjective + animal + emoji, 🎲 to reroll). Meanwhile the browser creates a
   non-extractable WebCrypto P-256 install key and solves the provisioner's
   proof-of-work in web workers. Then `/v1/provision` with game `marcade` (namespace
   `guest`, user ids `@guest_<id>:marcade.app`) → session → join → open the app.
   The same browser gets the same guest account back (the provisioner re-issues per
   install key). The guest device skips the unlock step: it is the account's only device.
4. **Keeping the account** ("Keep this account?" banner): password or e-mail via the
   provisioner's upgrade endpoints. Keeping clears `user_type`, so the account then
   federates like any other. Guests nobody keeps are removed by the provisioner's
   lifecycle (spec § 9).

## Consequences

- Provisioner (`marcade-cabinet`, provisioning.md § 12): CORS for the Player hosts, game
  `marcade` (`guest: true`), `user_type` set on provision (fail closed: unmarked →
  deactivated) and cleared on `/v1/upgrade/password`, `POST /v1/guest-rooms`.
- Marcade (`src/v2/guest/`): "Join as a guest" on the sign-in screen (v2 only), name roller,
  "Keep this account" in the top bar, "Play with guests" on the app page.
- Homeserver: deploy with `-f guests-stay-home.yaml` and the module ConfigMap (see that
  file's header).

## Done when

- A guest's join to a room created elsewhere fails with 403, a join to a `marcade.app`
  room succeeds, an invite of a remote user fails — module unit tests
  (`test_guests_stay_home.py`) and a live check on `marcade.app`.
- A signed-out phone opens a shared link, taps "Join as guest", and is in the app in
  under 10 s (e2e, to write).

## Amendment (2026-12-25): guests are `guest_*`, kept guests are listed in a registry room

Replaces the `user_type` mark of Decision 1 and 4. MAS never issues the Synapse admin scope to the
provisioner's `client_credentials` client (only interactive grants may hold it), so the first
deploy could not mark anyone and every guest creation failed closed.

1. **A guest is a `marcade.app` account whose localpart starts with `guest_`.** Matrix ids never
   change, and on marcade.app only the provisioner creates accounts (registration is closed;
   the provisioner reserves the `guest` namespace). No admin call is needed.
2. **Keeping the account** writes `io.marcade.guest.kept` (state key = user id,
   `{"kept": true}`) into the provisioner's **kept registry**, a private room
   `#marcade-guests-kept:marcade.app` where only the Cabinet bot may send state. The module
   reads that state from the local database and ignores markers from anyone else.
3. Everything else in this ADR stands.

## Learnings

- 2026-12-25: MAS (`authorization_grant.rego`) allows `urn:synapse:admin:*` only for
  interactive grants (authorization code, device code) of admin users, never for
  `client_credentials`; `admin_clients` grants only `urn:mas:admin`. Hence the amendment above.
- 2026-12-25: the join spam-check runs before Synapse attempts a remote join, so a refused
  guest never contacts the remote server. Remote knocks bypass spam checkers entirely.
- 2026-12-25: PoW in plain JS SHA-256 runs ~3.5 M hashes/s per desktop core (20 bits ≈ 0.3 s);
  WebCrypto's async digest is far too slow for this.

## Known gaps

- Knocks have no Synapse spam-checker callback: a guest can still knock on a remote
  room. Acceptable for now (a knock only shows a request).
