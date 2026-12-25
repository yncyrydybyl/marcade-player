# Open questions for v2

Not decided. Each becomes an ADR (or an amendment) once answered (ADR 0013).

## Q1 — What does an app installed in a space mean for the rooms in it?

A space is a room, so an app can always be installed *in the space room*. The question
is what the child rooms get.

| Option | What it means | + | − |
|---|---|---|---|
| **A. Space only** | The app lives in the space room and runs against it. Children get nothing. | Simple; exactly today's Matrix semantics; one install, one data home. | Members must open the space to find it; data in the space room, not where people talk. |
| **B. Shown in children, runs in the space** | Children show "from <space>"; opening runs it against the space room. | One shared app for a whole community (e.g. one board, one barcamp). | Needs cross-room awareness; members of a child who aren't in the space can't use it. |
| **C. Shown in children, runs per child** | The space app is a template: in each child it runs against that child room, with no state event there. | "Install once, every room has it"; no write in each child. | Child moderators didn't consent; other clients won't show it; resembles a personal app forced on everyone. |
| **D. Fan-out install** | Installing into a space writes the widget into every child room (that I may write). | Plain room apps; every client sees them. | Many state events; drift as children are added; partial when power levels differ; noisy to undo. |
| **E. Space shelf** | Space apps are *suggestions*; each child room adds them with one click. | Rooms keep control; cheap; good UX for curated spaces. | Not automatic; still one install per room. |

Leaning (not decided): A as the base, E as the UI on top; B later if a real use case
(BarCamp) needs it. Related: issue #30, Q5.

## Q2 — Room-less personal apps

An account app with no room at all (calendar across all rooms, notes, a dashboard).
The Widget API binds a widget to one room (host SDK parity §4).
Options: (a) not supported; (b) run against a private "home" room Marcade creates;
(c) a multi-room capability (`timeline:*`) for personal apps only. The WG suggests
single-user features fit native/module better; (b) is the cheapest Matrix-native path.

## Q3 — Probe mode in v2

ADR 0006: one driver, a *strict* mode (real consent, origin checks) and a deliberately
weakened *probe* mode (grant every capability, relaxed origins, all traffic logged) to
study Widget API weaknesses. With the host SDK the driver is no longer ours.
Options: (a) drop it, use the SDK's `widget-host` dev tools; (b) a probe
`WidgetHostPlatform` that approves everything and logs; (c) contribute a probe switch
upstream.

## Q4 — Built-in apps: which, and how they are offered

Which features ship as built-in apps (PDF signer, …), whether a built-in app can be
promoted to an account app, and how a built-in app is suggested in context ("Sign"
next to a PDF).

## Q5 — Cross-room reads

BarCamp needs its parent space (issue #30); the host SDK serves one room per widget by
design. Options: a per-widget extra-room grant upstream; a second backend for the
space; or accept the limitation for v2.

## Q6 — When to write `m.widget`

ADR 0015 writes the legacy event until Element reads `m.widget`. Who watches for that,
and do we offer a migration of existing installs?

## Store (S1–S6)

Decentralised-store questions live in [`docs/store/SPEC.md` §10](../store/SPEC.md):
review authenticity after promotion, peeking app spaces without joining, Desk room per
publisher vs. per app, who defines audiences, paid content beyond updates, prepaid credit,
maintainers of mxc-only apps (S7).

UX sketches of Q1 options A, B and E: [`docs/v2/ux/`](ux/UX-CONCEPTS.md) (`room-page-spaces.svg`).
