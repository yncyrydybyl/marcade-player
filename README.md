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

## Milestones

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
Apache-2.0. *(Not legal advice; Licensor/contact fields still to be filled.)*
