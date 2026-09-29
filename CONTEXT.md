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
