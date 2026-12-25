# Marcade Player 2.0 — release plan

Spec: ADR 0013–0025. Process: ADR 0013. Each milestone is done when its test passes
in CI (unit) or against the local ESS cluster (e2e), Chromium + Firefox.

| # | Milestone | ADRs | Done when |
|---|---|---|---|
| **V0** | **Spike: toger5's stack in our build.** `matrix-sdk-uniffi-js` as the client + `@matrix-widget-sdk/host` + TS `MatrixBackend`; QR login with our overlay (0004/0005/0009); test widget (legacy via compat wrapper and MSC4412) sends/reads in an encrypted room. | 0014 | e2e: QR + SSO login; legacy + new test widget round-trip an encrypted message. Go/no-go. |
| V1 | **Skeleton beside v1.** New entry + router, path routes, `next.marcade.app` deploy, reused login/unlock. | 0021, 0025 | `next.marcade.app` signs in (QR + SSO) and reloads signed in. |
| V2 | **Room Index.** `sync_extra_state_for_all_rooms` for widget state, index from RoomListService diffs, IndexedDB snapshot. | 0019 | bench: 5 000-room fixture meets both budgets; e2e: rooms + their apps visible without `/joined_rooms`. |
| V3 | **Room selector.** Facets, ranking, power-level gating, keyboard. | 0020 | component tests on the 5 000 fixture; e2e keyboard-only pick. |
| V4 | **Three circles + catalog.** Installations model, catalog index fetch, Home (Mine / Rooms / Store / All). | 0016, 0017, 0024 | e2e: an app installed in 2 rooms + account shows as one tile, badged both circles. |
| V5 | **Install everywhere.** Store widget `io.marcade.install` (store-widget release), install sheet → Mine / room / space; read both widget formats, write legacy. | 0015, 0017, 0018 | e2e: install from store into Mine, a room and a space; Element Web sees the room install. |
| V6 | **Links + instant open.** `/a`, `/r`, `/r/<room>/<widget>`; target survives login; single-room boot; PWA per link; device-aware sign-in. | 0021, 0022, 0023 | e2e: cold link → login → app; warm link ≤ 1.5 s; Android home-screen install manual check (Pixel Fold). |
| V7 | **Hardening + parity.** Reference widgets (expenses, BarCamp, NeoBoard, poll) on v2; consent; probe mode decision; remove `vendor/`. | 0006, 0014 | all v1 e2e specs green on v2. |
| S1 | **Matrix listing (read).** Directory walk, app spaces, merge with `catalog.json` by space id; Store circle shows both. | 0026, 0027 | e2e: an app only in a test directory space (not in `catalog.json`) appears and installs. |
| S2 | **Follow + review.** Follow without joining (ADR 0028 amd., 0032); release notices in Home; post a review to a public `reviews` room. | 0028, 0032, 0030 §1, §5 | e2e: follow (no join), publisher posts a release, user sees "update"; review shows with rating. |
| **R** | **Switch.** `marcade.app` → v2, v1 at `classic.marcade.app` for one release. | 0025 | parity checklist signed off; rollback rehearsed. |

## Amendment (2026-12-25): a preview ships before V0

**V1-preview** (done): Home (Just me / Shared / Store, All), the native app page `/a/<id>`,
the room page `/r/<room>` with "Join" and "Add app", app links `/r/<room>/<widget>` with a
Share dialog (link + QR), a keyboard room picker, and a 15 s watchdog on "Restoring your
session…". It runs on the **v1 engine** (our SDK fork, v1 widget driver), because none of
it depends on the host SDK. V0 still decides the engine swap; V1–V6 then move onto it.
Tests: unit (`src/v2/*.test.ts`); e2e on the local ESS cluster still to add.

## Order and parallelism

```
V0 ─► V1 ─┬─► V2 ─► V3 ─┐
          │             ├─► V5 ─► V6 ─► V7 ─► R
          └─► V4 ─┬─────┘
                  └─► S1 ─► S2 ─────────────┘
```
V0 is the go/no-go: if the host SDK can't carry encrypted traffic in WASM, ADR 0014 is
amended before anything else is built on it. Store-widget change (V5) can start any time.

## v2.1 — the shop (store bot), after the switch

Account room and *My Marcade* space, Desk rooms, staged reviews and audience rooms,
paid updates rooms (invite/kick from subscriptions). ADR 0029, 0030 §2–4, 0028 §2.
Kept out of 2.0 on purpose: it needs a bot and a ledger; 2.0 stays client-only.

## Spec work (runs alongside)

`docs/store/SPEC.md` to the Widgets WG as the Discovery & Distribution strawman; MSC
drafts in the order of SPEC §9 (1 → 3 → 7 first: they unblock other clients).

## Upstream work (runs alongside)

- matrix-rust-sdk PRs for our QR patches 0004, 0005, 0009 (`docs/v2/sdk-fork-migration.md`).
- Issues/PRs to toger5: patch hook in `build.sh`, npm release of `matrix-sdk-uniffi-js`.

## Open questions

[`OPEN-QUESTIONS.md`](./OPEN-QUESTIONS.md): spaces (Q1), room-less personal apps (Q2),
probe mode (Q3), built-in apps (Q4), cross-room reads (Q5), when to write `m.widget` (Q6).
