# Marcade

**Marcade** (Matrix + Arcade) is a standalone web app that loads and runs Matrix
widgets, serving as a **fallback** when a Matrix client does not support widgets.
It doubles as a workbench for probing weaknesses in the Matrix Widget API, and is
built to eventually host a curated library of collaborative **Apps**.

**Live:** <https://marcade.app>

> Status: **implementation underway.** M1–M3 widget work is live — the app in
> [`src/`](./src/) plus the vendored SDK fork in [`vendor/`](./vendor/) run the
> NeoBoard widget end-to-end (unencrypted **and** E2EE) on https://marcade.app. See
> the domain model ([CONTEXT.md](./CONTEXT.md)) and architecture decisions
> ([docs/adr/](./docs/adr/)).

## What it is (and isn't)

- **Widget** = the protocol layer (Matrix Widget API: iframe + `postMessage` +
  capabilities). Marcade runs *arbitrary* widgets.
- **App** = the product layer: a curated, collaborative widget from our library.
  Every App is a Widget; not every Widget is an App.

See [CONTEXT.md](./CONTEXT.md) for the full glossary.

## Architecture at a glance

Marcade is its own minimal Matrix client (it holds its own session and acts as the
Widget Driver), built on **matrix-rust-sdk compiled to WASM** — not matrix-js-sdk —
because the Rust SDK ships a native widget driver and native E2EE.

| ADR | Decision |
|-----|----------|
| [0001](./docs/adr/0001-player-is-its-own-matrix-client.md) | Marcade holds its own Matrix session (is a client) |
| [0002](./docs/adr/0002-e2ee-from-the-start.md) | E2EE from the start; crypto is rust-sdk-native |
| [0003](./docs/adr/0003-mas-oidc-only-auth.md) | Auth is OIDC-native (MAS) only |
| [0004](./docs/adr/0004-foundation-matrix-rust-sdk-in-wasm.md) | Foundation: matrix-rust-sdk in WASM; aurora is reference only |
| [0005](./docs/adr/0005-vendor-our-own-rust-sdk-fork.md) | Vendor our own rust-sdk fork from the start |
| [0006](./docs/adr/0006-strict-and-probe-modes-in-one-player.md) | One player, two modes: strict + probe |
| [0007](./docs/adr/0007-widget-discovery-and-template-in-ts-layer.md) | Widget discovery + URL templating live in our TS layer |
| [0008](./docs/adr/0008-qr-login-only-no-recovery-ui-in-m1.md) | QR-code login only; no recovery UI in M1 — *superseded by 0011* |
| [0009](./docs/adr/0009-clean-room-to-preserve-license-freedom.md) | Clean-room the widget pump to preserve license freedom |
| [0010](./docs/adr/0010-license-bsl-decaying-to-agpl.md) | License: BSL 1.1, non-production, 2 years (amended from 4), → AGPL-3.0 |
| [0011](./docs/adr/0011-qr-plus-sso-with-recovery-ui.md) | QR **and** SSO login, with a recovery/verification UI (supersedes 0008) |
| [0012](./docs/adr/0012-sign-in-flow.md) | The sign-in flow is the whole page; two ways in, one unlock step |
| [0013](./docs/adr/0013-spec-driven-development.md) | Spec-driven development: ADR → release plan → code |
| [0014](./docs/adr/0014-widget-host-on-matrix-widget-sdk.md) | Widget host on toger5's matrix-widget-sdk (supersedes our driver/pump); fork → `matrix-sdk-uniffi-js` |
| [0015](./docs/adr/0015-widget-state-events-read-both-write-legacy.md) | Read `m.widget` + legacy widget state, write legacy |
| [0016](./docs/adr/0016-apps-installations-and-three-circles.md) | Apps vs. installations; three circles: Mine, Rooms, Store |
| [0017](./docs/adr/0017-personal-apps-in-account-data.md) | Personal apps: no room state, run in a room's context (account + built-in) |
| [0018](./docs/adr/0018-store-via-store-widget-and-install-intent.md) | Store = store widget; installs via `io.marcade.install` |
| [0019](./docs/adr/0019-room-index-on-room-list-service.md) | Own Room Index fed by the RoomListService |
| [0020](./docs/adr/0020-one-room-selector.md) | One faceted, keyboard-first room selector |
| [0021](./docs/adr/0021-links-are-entry-points.md) | Three link shapes are entry points |
| [0022](./docs/adr/0022-instant-app-from-a-link.md) | An app link opens before the full sync; PWA per link |
| [0023](./docs/adr/0023-sign-in-and-verify-for-links.md) | Sign-in and verification optimised for links |
| [0024](./docs/adr/0024-v2-ui-shell.md) | v2 shell: Home with three circles, app full screen |
| [0025](./docs/adr/0025-v2-ships-beside-v1.md) | v2 built beside v1 on next.marcade.app, switched at parity |
| [0026](./docs/adr/0026-two-catalog-sources-one-model.md) | Two catalog sources (static JSON, Matrix app spaces), one model |
| [0027](./docs/adr/0027-app-space-rooms-by-role.md) | An app is a space; rooms found by role, audience, access |
| [0028](./docs/adr/0028-subscribe-is-join.md) | Subscribing is joining; paid rooms managed by a bot |
| [0029](./docs/adr/0029-user-rooms-account-and-desk.md) | Account room (user ↔ store), Desk room (user ↔ publisher) |
| [0030](./docs/adr/0030-reviews-are-staged.md) | Reviews are staged: private → audience → public |
| [0031](./docs/adr/0031-specify-the-open-parts-keep-the-shop-local.md) | Standardise what clients share; keep the shop store-specific |
| [0032](./docs/adr/0032-app-source-and-client-driven-updates.md) | One typed source; updates are driven by the client |
| [0033](./docs/adr/0033-trust-and-consent-policy.md) | Trust comes from the client; capabilities are declared up front |
| [0034](./docs/adr/0034-display-context-and-input-apps.md) | Apps are told where they are shown; input apps open from "+" |
| [0035](./docs/adr/0035-guest-accounts-stay-home.md) | Guest accounts: one tap in, and they stay home |
| [0036](./docs/adr/0036-startup-failure-reports.md) | Startup failures report themselves (rageshake) |

## Milestones

**v2 (in planning):** see [docs/v2/RELEASE-PLAN.md](./docs/v2/RELEASE-PLAN.md).
Decentralised store: [docs/store/SPEC.md](./docs/store/SPEC.md) (diagram: `docs/store/store-model.svg`).

v1:

- **M1 = "Stable"** — `expenses-matrix-widget` runs end-to-end in an *encrypted*
  room (read state, send/read a message event, survive reload, Firefox + Chrome).
  App vibe-coding begins here.
- **M2** — Nordeck **BarCamp** (state-event writes, power levels).
- **M3** — Nordeck **NeoBoard** (to-device realtime, chunked events, authenticated
  media) — the Widget API weakness hardening test.

## Intended repo structure

Keep first-party code physically separate from the Apache-2.0 SDK fork, so the
licensing boundary stays clean (ADR 0005/0009/0010):

```
/                      first-party (BSL 1.1 → AGPL-3.0)
├── CONTEXT.md         domain glossary
├── docs/adr/          architecture decisions
├── src/               Marcade TS/React app + clean-room widget pump
└── vendor/            matrix-rust-sdk fork (Apache-2.0), own license
```

## License

First-party code: **Business Source License 1.1**, decaying to **AGPL-3.0** two
years after each release; only non-production use during the fuse. See
[LICENSE.md](./LICENSE.md) and ADR 0010. The vendored matrix-rust-sdk fork stays
Apache-2.0. Licensor: Yan Minagawa. *(Not legal advice.)*
