# Runbook — bump matrix-rust-sdk 0.15 → 0.17 (+ ubrn → uniffi 0.31), for the firefox fix

**Goal:** pull the 0.17 `EventCacheStore`/`LinkedChunk` IndexedDB query fixes
(#6061 / #5933 / #6200) that plausibly fix the firefox-only "index out of bounds"
wasm panic (see `ess-e2e-drift.md`). This is a **combined SDK + ubrn + uniffi-0.31
migration** — a long, iterative build. Do it in a fresh session with full context.

**Feasibility: confirmed.** A uniffi-0.31-capable ubrn exists (npm
`uniffi-bindgen-react-native@0.31.0-3`, current `latest`). The 0.15 setup used
ubrn 0.29.3 + uniffi 0.30 (pinned to 0.29.4 by patch 0001); 0.17 uses uniffi
0.31, so ubrn must move to 0.31.0-3 and **patch 0001 is dropped** (no downgrade
needed).

## Pins
- SDK ref (0.17.0): `cf099deb272f2ef44a0b8b8f7afd96004c3a822a`
- ubrn: `uniffi-bindgen-react-native@0.31.0-3` (npm) — or the matching
  `git+https://github.com/jhugman/uniffi-bindgen-react-native` tag for 0.31.0-3.

## Safety first
The generated bindings (`vendor/src/generated/`, incl. the 35 MB wasm) are **NOT
in git** and `yarn bindings` runs `ubrn:clean` which deletes them. A 0.15 backup
is at `…/scratchpad/vendor-generated-0.15-backup.tar.gz` (this session; re-make it
before starting: `tar czf backup.tgz -C vendor src/generated src/index.web.ts*`).
Work on a branch; keep `main`'s working 0.15 build intact until the bump is green.

## Steps
1. Branch `fix/firefox-sdk-bump-0.17`.
2. `vendor/package.json`: set the ubrn devDependency to `0.31.0-3`; `cd vendor && yarn install`.
3. `vendor/ubrn.config.yaml`: `ref:` → the 0.17 SHA above.
4. `vendor/build-wasm-bindings.sh`: **remove the patch-0001 apply step** (uniffi
   downgrade — not needed with ubrn/uniffi 0.31).
5. Patches: 0003 & 0005 apply clean at 0.17/0.18; **0002 & 0004 need regenerating**
   (both target `bindings/matrix-sdk-ffi/src/qr_code.rs`, which changed). Regenerate
   them against the 0.17 tree (they expose `QrCodeData::to_bytes` and surface the
   QR-login error detail — re-locate those two edits in the new file).
6. `yarn --cwd vendor bindings` — the heavy rust→wasm build. Expect iteration:
   uniffi-0.31 checksum/ABI must match ubrn 0.31.0-3; the two-pass build + the
   post-build fixups (dedupe glue/exports, `wasm-opt`) in the script may need tweaks.
7. **App FFI adaptation** — regenerated `vendor/src/generated/*.ts` may change the
   surface the app depends on. Re-check against 0.31/0.17:
   - `src/matrix/ffi.ts` (facade: `makeWidgetDriver`, `WidgetDriver.run` incl. the
     `{ signal }` asyncOpt added for G6, `WidgetDriverHandle`, `Client.session()`).
   - `src/matrix/login.ts` (`ClientBuilder`, `IndexedDbStoreBuilder`,
     `restoreSession`, `newLoginWithQrCodeHandler`, `SlidingSyncVersion`).
   - `src/widget/capabilities.ts` (the structured `WidgetCapabilities` shape:
     read/send `WidgetEventFilter` tags + flags — verify unchanged at 0.17).
8. Verify: `npm run typecheck` + `npm test`; then
   `npm run test:e2e -- e2e/m1-widget.spec.ts` on **both** projects — the goal is
   **firefox green** (no `index out of bounds` panic) while chromium stays green.
9. If firefox is fixed: commit the vendor changes + regenerated pins, update
   `ADR 0004/0005` (uniffi/ubrn/SDK versions), and note it in `ess-e2e-drift.md`.
   If NOT fixed: the panic wasn't the 0.17 EventCacheStore change — capture a fresh
   firefox stack and reassess (symbol build to pin the exact function).

## Fallback
If the ubrn 0.31 build doesn't converge, fall back to the **symbol-rebuild at
0.15** (drop `--strip-debug --strip-dwarf` in `build-wasm-bindings.sh` step 11,
add `console_error_panic_hook`) to pin the exact panicking rust function and patch
it directly on 0.15 — no toolchain migration.

## Outcome (2026-08-07) — executed on `fix/firefox-sdk-bump-0.17`

The bump converged and **fixed the firefox `index out of bounds` panic** (chromium
stays green; typecheck + 20 unit tests green). See `docs/ess-e2e-drift.md`
"Firefox — RESOLVED by the 0.17 SDK bump". Deviations from the steps above, all
necessary and confirmed:

- **Step 5 — patch 0002 was not regenerated but *dropped*.** `QrCodeData::to_bytes`
  is provided upstream in 0.17, so re-adding it would be a duplicate definition.
  Patch 0004 was regenerated as written.
- **Step 6 — two build fixes not anticipated by the runbook:**
  1. `ubrn.config.yaml` `web.features` dropped `native-tls` (removed from
     `matrix-sdk-ffi` in 0.17) → now `["js","indexeddb"]`.
  2. New fork patch **0006** removes the unconditional `matrix-sdk/experimental-search`
     from the ffi dep array (pulls `tantivy→fs4→rustix→errno`, which fails to build
     on `wasm32-unknown-unknown`).
- **Later NeoBoard patches (2026-08-16, out of this bump's scope):** `0007` (widget
  caps `turn_servers` + `upload_file`) and `0008` (widget `read_events` limit u32→u64
  + MSC3846 turn-server watch/update + **E2EE `read_events` decrypt**) were added after
  this runbook. Current applied set is `0003`–`0008`; see `vendor/build-wasm-bindings.sh`
  and `HANDOVER-e2e-neoboard.md`.
- **wasm-bindgen CLI** had to be bumped **0.2.105 → 0.2.114** to match 0.17's pinned
  `wasm-bindgen` crate (the post-processing step enforces exact schema match). This
  is a machine-level toolchain requirement, not a repo change.
- **Step 7 — new runtime dep `@ubjs/core@0.31.0-3`.** ubrn 0.31 imports its
  generated-binding runtime as the bare specifier `@ubjs/core`; installed as an app
  dependency so vite/tsc/node resolve it. No other app-FFI changes were needed
  (surface-compatible; `npm run typecheck` clean).
- **Step 8 — firefox `sent:` not captured clean** due to an ESS login rate-limit
  (`429`) on the test account + a separate consent-timing follow-up; both are
  independent of the panic. Details in `docs/ess-e2e-drift.md`.
