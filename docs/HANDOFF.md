# Marcade — State, Findings & Next Tasks

_Snapshot: 2026-07-27. Marcade = standalone Matrix widget player + a library of
collaborative Matrix apps you can drop into rooms._

> **⚠️ Superseded (2026-08-16).** This is a pre-NeoBoard snapshot; the branch, issue,
> and patch status below is historical. For current state see
> [HANDOVER-e2e-neoboard.md](../HANDOVER-e2e-neoboard.md): the NeoBoard widget work
> (PR #7 + #8) is merged to `main` and live on marcade.app, including E2EE. Issue #5
> (rust-sdk driver ↔ widget-toolkit capabilities handshake) is resolved.

## Current state

### Branches (GitHub: `yncyrydybyl/marcade`, private)
- **`main`** — tabbed workspace (Rooms / Apps / Wishes) + the full QR-login fixes.
- **`feat/qr-grant-completion`** — merged into `main` (kept as a reference branch).
- **`feat/robust-room-listing`** — **not yet merged.** Two real fixes:
  - room listing via the CS API `/joined_rooms` (sync-independent; the Rooms tab
    populates immediately after login/restore instead of waiting on sliding-sync).
  - the widget host now honors the widget's `waitForIframeLoad` (see findings).

Sibling repo: **`yncyrydybyl/marcade-market-wishes`** (private) — README + app-wish
issue template + labels + one seed wish. Referenced by the Wishes tab.

### Open issues
- **#2** Rooms tab: render opened widgets through the driver.
- **#3** Apps: host the 10 catalog widgets (replace `*.example` placeholder URLs).
- **#4** Make the Market Wishes repo public (Wishes-tab links need it).
- **#5** Widget host: rust-sdk driver ↔ widget-toolkit capabilities handshake stalls.

### Dev environment
- Local ESS cluster (`ess` namespace, k3d) on `*.ess.test`. Synapse 1.156, MAS.
  Rendezvous TTL patched 60s→15min (`local-ess-cluster/patches/sitecustomize.py`,
  wired via `values.yaml` + `setup.sh`).
- Marcade dev server: `yarn dev` → http://localhost:5173.
- WASM bindings: `vendor/rebuild-incremental.sh` (fast) or `vendor/build-wasm-bindings.sh`
  (clean). Patches 0003–0008 in `vendor/patches/` (0001/0002 dropped in the 0.17 bump).
- `/marcade-dev` skill (`.claude/skills/marcade-dev/`) — guide for building good
  Matrix widgets. Note: `.claude/` is gitignored, so it's local-only.

## Findings & insights

### QR login (MSC4108) — RESOLVED on Marcade's side
The player's QR grant now runs end-to-end (proven by a headless reciprocal-grant
harness reaching `POST /keys/device_signing/upload → 200`). Four distinct bugs, all
fixed (details in `docs/mobile-grant-TODO.md §E`):
1. **`RuntimeError: unreachable`** — RFC8628 device-code exchange used
   `tokio::time::sleep`, which traps on wasm32. → patch 0003 (`matrix_sdk_base::sleep`).
2. **`HumanQrLoginError.Unknown` (no detail)** — the FFI flattened errors. → patch 0004
   carries the source error's Debug string; App.tsx reads `err.inner[]`.
3. **The real `Unknown` = `MismatchedAccount`** — a leftover Olm account in the
   persistent IndexedDB crypto store made `activate()` reject the fresh QR account.
   → `wipeMatrixStores()` before each QR login (`src/matrix/login.ts`).
4. **Hang in `syncing-secrets`** — Curve25519 device IDs containing `/` broke the
   grant side's `GET /devices/{id}` (404 M_UNRECOGNIZED). → patch 0005 rejects device
   keys with `/` or `+`.
- **`NotFound`** was the 60s rendezvous TTL (fixed cluster-side, see above).
- **Remaining (external, not our bug):** with a physical **Element X** granter, the app
  backgrounds when the MAS consent opens in an external Android browser and suspends its
  rendezvous poll, so it never sends the secrets bundle. Mitigation: return to Element X
  immediately after approving. The headless harness is the reliable E2E path.

### Widget hosting — partially working; blocker in #5
Building a NeoBoard 2-user collaboration test surfaced:
- **Room listing must not depend on sliding-sync** — `client.rooms()` lags/400s in the
  restore path; switched to the CS API (fixed, `feat/robust-room-listing`).
- **`waitForIframeLoad` must be honored** — `RoomWidget` hardcoded
  `initAfterContentLoad: true`, so the driver waited forever for a `content_loaded` that
  widget-toolkit widgets (NeoBoard/poll/barcamp) never send → handshake deadlock right
  after `supported_api_versions`. Fixed (`feat/robust-room-listing`); the driver now
  advances to the capabilities request.
  > **Correction (2026-09-09):** "honoring" it was itself wrong. The spec meaning of
  > `waitForIframeLoad` is the INVERSE of its name (true = start immediately, false =
  > wait for `content_loaded`), and Marcade mapped it straight through, so any widget
  > written by another client (Element writes no flag ⇒ default true) deadlocked
  > exactly as described above. The pump now never gates on `content_loaded` — it
  > negotiates on the widget's first inbound message. See the note in `driver.ts`.
- **BLOCKER (#5):** after the driver sends the `capabilities` request, **NeoBoard never
  responds** → stuck on "Loading…". The driver advertises only widget-API `0.0.1`; likely
  a version/compat gap between the rust-sdk widget driver and NeoBoard's newer
  `matrix-widget-api`/`@matrix-widget-toolkit`. Host-side; NeoBoard is stock.
- **StrictMode note:** the widget pump double-inits under React StrictMode (dev) →
  `FnOnce called more than once`. Tests run against a production build (`vite build` +
  `vite preview`) where StrictMode doesn't double-invoke. A proper fix would make the
  pump/driver setup StrictMode-safe (idempotent) — not yet done.

### The core design principle (see `/marcade-dev`)
A good Marcade app stores its shared state in **Matrix room state events, no backend**
(the Nordeck pattern: `net.nordeck.whiteboard.*`, `net.nordeck.poll.*`). Ephemeral
real-time (cursors) → to-device. This is what makes an app collaborative, portable, and
E2EE-friendly. Reference widgets: NeoBoard, matrix-poll, matrix-barcamp; survey in
`~/projects/marcade/marcade-store/matrix-widgets/OVERVIEW.md`.

## Next tasks (suggested order)
1. **Merge `feat/robust-room-listing` → `main`** (two verified fixes; user gated).
2. **#5 — widget-API capabilities handshake.** Investigate the rust-sdk widget driver's
   advertised widget-API versions and capabilities exchange vs `matrix-widget-api`. This
   unblocks hosting all widget-toolkit widgets (NeoBoard/poll/barcamp) and the 2-user
   NeoBoard collaboration integration test. Repro scaffolding: `scripts/neoboard-e2e-setup.sh`
   (builds a shared room + installs NeoBoard) + serve NeoBoard via `vite preview`.
3. **Make the widget pump StrictMode-safe** so widgets render in dev, not only in the
   production build.
4. **#2** render opened widgets through the driver (blocked by #5 for real widgets).
5. **#3** host the 10 catalog widgets; **#4** make the wishes repo public.

## Integration-test scaffolding (for #5 / #2, when resumed)
- `scripts/neoboard-e2e-setup.sh` — logs in two users (marcade, marcade2), creates a
  shared room, installs the NeoBoard widget (`waitForIframeLoad:false`), and writes
  per-user `?restore` fragments (roomId + widgetUrl) to files. Never prints tokens.
- Serve NeoBoard: `cd ~/projects/marcade/marcade-store/matrix-widgets/external-projects/matrix-neoboard/matrix-neoboard-widget
  && yarn vite build && yarn vite preview --port 5283 --outDir build`.
- Test Marcade against a **production preview** (`vite build` + `vite preview --port 4173`)
  and point the spec at it via `MARCADE_BASE=http://localhost:4173`.
- The whiteboard document is a `net.nordeck.whiteboard.*` CRDT (base64 chunks), so a
  faithful "drawing" must come from the real NeoBoard UI (canvas), not a hand-written
  state event.
