# Roadmap to M1 ("Stable")

The design (see [CONTEXT.md](../CONTEXT.md) and [docs/adr/](./adr/)) settles the
*what* and *why*. This is the *how*, ordered by dependency — each step builds on the
previous one. The goal is **M1 = "Stable"**: `expenses-matrix-widget` running
end-to-end in an encrypted room (read state, send/read a message event, survive
reload, Firefox + Chrome).

**Critical path: Step 1.** Until the trimmed rust-sdk bindings build *with the widget
feature*, nothing downstream can proceed. Everything before it (Step 0) is cheap.

## Step 0 — Bootstrap the repo

- Scaffold `src/` (first-party, BSL→AGPL) and `vendor/` (Apache-2.0 SDK fork),
  keeping the licensing boundary physically clean (ADR 0005/0009/0010).
- Set up the web toolchain (Vite + React + TS + Biome), modelled on `aurora` /
  `fit-neo-web`.
- **Open decision:** package manager — `fit-neo-web` and `aurora` use **yarn**,
  `expenses-matrix-widget` uses **pnpm**. Pick one before `package.json` exists.
- Done when: an empty SPA builds and serves.

## Step 1 — rust-sdk fork + bindings pipeline (the risk block)

- Fork `matrix-rust-sdk`; port `fit-neo-web`'s `ubrn.config.yaml` + Makefile.
- Trim the feature list **and enable the widget feature** — verify in
  `matrix-sdk-ffi` which feature exposes `makeWidgetDriver` (this is *the* reason
  for our own fork, ADR 0005).
- Done when: trimmed WASM/FFI bindings build reproducibly and expose the widget
  driver functions.

## Step 2 — QR login + session (ADR 0003/0008)

- Implement the `GeneratedQrLoginProgress` flow: Marcade shows a QR code, an
  existing device grants, session + crypto secrets persist to IndexedDB.
- Done when: logged into an encrypted test room, survives reload, no recovery UI.

## Step 3 — discovery + template layer in TS (ADR 0007)

- Read widget state events / account data; substitute the Element placeholders
  (`$matrix_user_id`, `$matrix_room_id`, `$org.matrix.msc*…`) ourselves in TS.
- Room-driven widget list + deep-link opener (Q5, option c).
- Done when: a widget can be selected from a room.

## Step 4 — clean-room widget pump + strict driver (ADR 0006/0009)

- Reimplement the ~100-line pump (`makeWidgetDriver` → `handle.send/recv` → iframe
  `postMessage`) clean-room from spec — never copying aurora.
- Real capability consent + origin validation (not aurora's stub).
- Done when: **strict mode** works.

## Step 5 — verify M1

- `expenses-matrix-widget` in an encrypted room: read state + send/read a message
  event through the driver; reload; Firefox + Chrome.
- Done when: **Stable reached → App vibe-coding begins.**

## After M1 (not part of Stable)

- **Probe mode** + Widget API weakness study (ADR 0006).
- **M2** Nordeck BarCamp (state-event writes, power levels).
- **M3** Nordeck NeoBoard (to-device realtime, chunked events, authenticated media).
- Static hosting + own domain (OIDC `client_metadata.json`).
- The **App Library**.

## Cross-cutting TODOs

- Fill `LICENSE.md` Licensor/contact fields; verify BSL text verbatim (ADR 0010).
- Keep multi-threaded WASM off, or COOP/COEP headers will collide with widget
  iframes (see #3 hosting discussion).
