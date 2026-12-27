# Marcade

Marcade (Matrix + Arcade) is a standalone web app that loads and runs Matrix
widgets, serving as a fallback when a Matrix client does not support widgets.
Longer term, it hosts a curated library of collaborative apps.

## Language

**Widget**:
The protocol layer. Anything defined by the Matrix Widget API — an iframe-embedded
web app declared in room state, talking to a host over `postMessage` and negotiated
capabilities. The Player runs arbitrary Widgets, not only our own.
_Avoid_: applet, integration, plugin

**App**:
The product layer. A curated, collaborative Widget from our library. Every App is a
Widget, but not every Widget is an App.
_Avoid_: using "app" for arbitrary third-party widgets

**Marcade** (the Player):
The project/product name (Matrix + Arcade). The standalone host being built here.
It plays Widgets when a user's Matrix client
cannot, and later showcases the App library. It holds its own authenticated Matrix
session (own login, own device) and acts as the Widget Driver — so it is itself a
minimal Matrix client (see ADR 0001).

**Widget Driver**:
The Matrix-side half of the Widget API: the party that receives a Widget's
capability requests over `postMessage` and fulfills them against a real Matrix
session. In a normal client the client is the Driver; in the Player, the Player is.

**Strict mode**:
The Player's real fallback behaviour — enforces capability negotiation, asks the
user for capability consent, and validates iframe origins. The only mode built
before M1 (see ADR 0006).

**Probe mode**:
A deliberately weakened Driver mode used to expose Widget API weaknesses —
permissive capabilities, wildcard origins, malformed messages — all logged. Shares
the same Driver as Strict mode; built after M1 (see ADR 0006).
_Avoid_: calling a buggy/permissive default "probe mode" — probe mode is deliberate
and logged, a bug is not.

**App Library**:
The eventual curated collection of collaborative Apps the Player is built to enable.

**Stable**:
The Player's v1 bar: after **QR-login** (see below) the user's device is provisioned,
the Player loads the `expenses-matrix-widget` in an *encrypted* test room and,
through the Driver, reads room state and sends/reads a message event
(decrypt/encrypt included), surviving a reload in both Firefox and Chrome. Reaching
Stable is when App-vibe-coding begins. BarCamp and NeoBoard are later milestones,
not part of Stable.
_Avoid_: "done", "finished" (Stable is a specific capability bar, not completeness)

**QR-login (grant)**:
The Player's only login method at the start (MSC4108, OIDC/MAS-based): the Player
shows a QR code that an existing signed-in device scans and *grants*, which also
transfers cross-signing/backup secrets so the Player comes up verified and able to
decrypt. Non-QR (SSO) logins do NOT get those secrets: the Player then offers
**emoji (SAS) verification** against another signed-in device first, and the
**recovery key** as the fallback (ADR 0011, issue #15). "Verified" alone means
cross-signed; encrypted rooms decrypt once the key backup is enabled on the
device (the backup key arrives via secret gossip after SAS, or via the recovery
key). Room keys are then fetched from the backup lazily, per session.

**Reference Widgets**:
The third-party widgets used to drive and prove the Driver, in ascending capability
order: `expenses-matrix-widget` (message events + read state), Nordeck **BarCamp**
(state-event writes, power levels), Nordeck **NeoBoard** (to-device realtime,
chunked custom events, authenticated media). They are external Widgets under test —
not Apps from our library.

## v2 vocabulary (ADR 0016–0018)

**Installation**:
One widget entry that points at an App: in account data (`m.widgets`), in a room, or in a
space. One App can have many Installations.
_Avoid_: "instance" for the state entry (an instance is a running iframe)

**Circles**:
How the v2 Home groups apps, by distance from the user: **Mine**, **Rooms**, **Store**;
**All apps** is their union. Diagram: `docs/v2/app-circles.svg`.

**Personal app** (UI: *Mine*):
An App with no state event in any room: a client extension on the Widget API. It runs
in the context of one room at a time, reads its data and may post into it; others see
what it posts, not the app (ADR 0017). Two kinds:
- **Account app**: stored in account data `m.widgets` (WG draft: *Account App*).
- **Built-in app**: provided by Marcade's config; the account doesn't know it.

**Room app** (UI: *Rooms*):
An App installed by a state event in a room or space the user is in. Everyone in that
room sees it (WG draft: *Room App*).

**Store**:
Every App a configured catalog (`catalog.json`, ADR 0018 amendment) offers. `marcade.store` is the default.

**Room Index**:
Marcade's own in-memory, IndexedDB-snapshotted list of rooms with the metadata the room
selector filters on, fed by the rust-sdk RoomListService (ADR 0019).

**Install intent**:
The `io.marcade.install` request the store widget sends when it runs outside a room;
Marcade then asks where to install (ADR 0018).

## Decentralised store vocabulary (ADR 0026–0031, `docs/store/SPEC.md`)

**Publisher**: owns an app's space and rooms (and usually a publisher bot).

**Curator** (store): owns directory spaces and makes claims about apps (trust level,
section, plans) as listings; runs the store bot. marcade.store is one curator among many.

**Directory space**: a curator's space that links app spaces (and sub-directories).

**App space**: the publisher's space for one app; its room id is the app's identity, its
state holds the metadata (`store.marcade.app` → `m.app`).

**Room role**: what a room in an app space is for (`app`, `updates`, `reviews`, `support`,
`content`), with an optional audience and an access mode (public, restricted, paid).

**Audience**: a group a publisher addresses separately (e.g. teachers, pupils), with its
own updates or reviews rooms.

**Follow** (was *Subscribe*): read an app space and its updates room without joining;
recorded only in the user's account data (ADR 0028 amendment).
_Avoid_: "subscribe" for free updates; keep it for paid plans.

**Source**: where an App's code comes from: `url`, `mxc` or `room` (ADR 0032).

**Update policy**: per installation, `auto` or `approve` (ADR 0032).

**Trust vector**: why the client trusts an App: `config`, `listing`, `room` (ADR 0033).

**Display context**: where an App is shown: `fullscreen`, `sidebar`, `homescreen`,
`input`, `timeline` (ADR 0034).

**Input app**: an App opened from the "+" menu by the composer; posts and closes (ADR 0034).

**Account room**: private room user ↔ store bot; the user's configuration at that store.

**Desk room**: private room user ↔ publisher bot; private reviews, feedback, support.
_Avoid_: "DM" (it is a bot-created room with fixed power levels, not a DM)

**Catalog JSON**: a store's static `catalog.json`, a render of its directory.

## Guests (ADR 0035)

**Guest account**: a `marcade.app` account `@guest_…` made in one tap by the cabinet
provisioner. It **stays home**: it can only join rooms created on `marcade.app` and cannot
invite other servers' users. **Keeping** it (setting a password) lists it in the **kept
registry** room and lifts the limit. Not Matrix's built-in `kind=guest`. The UI never says
"guest": people **play without an account** and may **save** it later (amendment 2).

**Invite people**: the host's one button: a room anyone can join, on `marcade.app`, with the
app in it, and a share sheet (link, QR). **Invite link**: that room's `/r/<room>/<app>` link.

## Reports (ADR 0036)

**Startup report**: a rageshake report (`app=marcade`, `label=startup`; `widget-open` when an app fails to open) the startup
fallback sends once when Marcade could not start: error, user agent, build, timings.
Nothing personal.
