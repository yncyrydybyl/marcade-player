# ESS E2E drift — `m1-widget` "widget sends a message" regression

_Read-only diagnosis. No app/source code changed; only this findings doc was
written. Reproduced on `feat/session-restore` (verified failing on pristine
`main` too, so this is environment/config drift, not a code regression in the
widget/pump/driver.)_

## TL;DR

`e2e/m1-widget.spec.ts` › "widget sends a message through the driver in an
encrypted room" fails for **two independent reasons**, both drift:

1. **CA/trust.** Node 25 no longer trusts the OS trust store for `fetch()` by
   default, so the Node-side fixture (`e2e/support/homeserver.ts`) throws
   `TypeError: fetch failed — unable to verify the first certificate`
   (`UNABLE_TO_VERIFY_LEAF_SIGNATURE`) hitting `https://synapse.ess.test`. The
   ESS CA _is_ in the system store but Node ignores it. The file's own comment
   claims `NODE_TLS_REJECT_UNAUTHORIZED=0` is "set in the runner" — it is **not
   set anywhere** (`test:e2e` is a bare `playwright test`).

2. **Homeserver config drift (this is the real "widget never sends" cause).**
   Commit `84fadbd` (Aug 5, "config: runtime-overridable homeserver (default
   matrix.datanauten.de)") replaced the hardcoded
   `const HOMESERVER = "https://synapse.ess.test"` with a resolution chain that
   **defaults to `https://matrix.datanauten.de`**. Nothing in the e2e path
   overrides it. The fixture still logs in / creates the room / mints the token
   on `synapse.ess.test`; the browser app then presents that ess.test token to
   `matrix.datanauten.de` → **401**. `/joined_rooms` 401s → the app shows "No
   rooms yet", the `RoomWidget` never mounts, the widget iframe is never created,
   and `widget-status` is never rendered — hence the 45 s timeout with
   "element(s) not found". **The widget send is never even attempted; the pump
   never runs.** This is _not_ a widget/driver/handshake bug (the N1 race is not
   triggered here).

The ESS cluster itself is healthy (Synapse + MAS both up).

---

## Evidence

### CA/trust, reproduced

```
# default Node 25
node -e "fetch('https://synapse.ess.test/_matrix/client/versions')..."   → ERR UNABLE_TO_VERIFY_LEAF_SIGNATURE
# with the system store
NODE_OPTIONS='--use-system-ca' node -e "..."                             → OK 200
# with the explicit CA file
NODE_EXTRA_CA_CERTS=/etc/pki/ca-trust/source/anchors/local-ess-cluster-ca.crt node -e "..." → OK 200
```

The CA is `CN=ess-ca`, present at
`/etc/pki/ca-trust/source/anchors/local-ess-cluster-ca.crt`
(`openssl verify` against it: `Verification: OK`). It signs the
`synapse.ess.test` leaf.

### Widget-never-sends, root cause

Run: `NODE_OPTIONS='--use-system-ca' npx playwright test e2e/m1-widget.spec.ts
-g "widget sends a message" --project=chromium` (with `--use-system-ca` the
harness gets past login; the app then fails as below).

**Trace network (`test-results/**/trace.zip` → `0-trace.network`):** the browser
app talks to the **wrong homeserver** and is rejected:

```
 8×  401  GET  https://matrix.datanauten.de/_matrix/client/versions
 2×  401  GET  https://matrix.datanauten.de/_matrix/client/v3/joined_rooms
 2×  404  GET  https://matrix.datanauten.de/_matrix/federation/v1/version
```

There are **zero** requests to `synapse.ess.test` from the browser.

**DOM snapshot (`error-context.md`):** session restored, but room list empty —

```
- text: ready @marcade:ess.test
- heading "Your rooms"
- paragraph: No rooms yet. Add a widget from the Apps tab to create one.
```

(`session-user` shows `@marcade:ess.test` because it is read from the restore
fragment / `client.userId()`, not validated against the server.)

**Console:** only Vite/React noise plus five `Failed to load resource: 401` and a
`404`. **No `[pump] …` lines at all** — `RoomWidget.onTraffic` never fired
because `RoomWidget` never mounted. The handshake never started; the widget's
`sendRoomEvent` is never reached.

**Why the wrong host:** `src/config.ts` resolves
`window.MARCADE_HOMESERVER → import.meta.env.VITE_HOMESERVER →
"https://matrix.datanauten.de"`. In the e2e dev server `public/config.js` sets no
override and `VITE_HOMESERVER` is unset, so it falls to the hardcoded public
default. `src/App.tsx` restore path (`restoreFromToken({ homeserverUrl: HOMESERVER
})`, `getSessionInfo(client, HOMESERVER)`) and `src/matrix/api.ts`
`csFetch`/`listRooms` all use that value. The fixture
(`e2e/support/homeserver.ts`, `HS_BASE = "https://synapse.ess.test"`) does not.
Token issued by ess.test ≠ token accepted by matrix.datanauten.de → 401.

**Drift commit:** `84fadbd` — before it, `App.tsx` had
`const HOMESERVER = "https://synapse.ess.test"`; the M1 test last passed
(`test-results/.last-run.json: passed`) at that hardcoded default (Step 5,
`5d50122`). The widget fixture (`widget-test/widget.ts` / `widget.js`) and the
spec are unchanged since Step 5, confirming the fault is config, not fixture.

### Cluster is healthy (not an outage)

```
curl -k https://synapse.ess.test/_matrix/client/versions  → 200, versions up to v1.12
https://mas.ess.test/                                     → 200
```

So MAS and Synapse are up; the room the fixture created exists on ess.test — the
app simply never asks ess.test for it.

---

## The fixes

Both are harness-side. **No app/source change is required** (and none should be
made — the `matrix.datanauten.de` default is correct for the public deploy; the
e2e run just has to point the dev bundle back at the dev cluster).

### 1. CA/trust — permanent, no manual `NODE_OPTIONS`

Commit the ESS CA into the repo and point Node at it from the `test:e2e` script.
This fixes the Node-side `fetch` in the Playwright **worker** process (where
`homeserver.ts` runs — the browser side is already covered by
`ignoreHTTPSErrors: true`).

- Add the cert (copy of `/etc/pki/ca-trust/source/anchors/local-ess-cluster-ca.crt`,
  `CN=ess-ca`) at `e2e/support/ess-ca.crt`.
- `package.json`:

  ```jsonc
  // before
  "test:e2e": "playwright test",
  // after — one wrapper fixes BOTH problems (see §2 for VITE_HOMESERVER)
  "test:e2e": "NODE_EXTRA_CA_CERTS=e2e/support/ess-ca.crt VITE_HOMESERVER=https://synapse.ess.test playwright test",
  ```

`NODE_EXTRA_CA_CERTS` is preferred over `--use-system-ca` (no dependence on the
machine's OS trust store) and over `NODE_TLS_REJECT_UNAUTHORIZED=0` (that
disables _all_ TLS verification). Also correct the stale comment in
`e2e/support/homeserver.ts` that claims `NODE_TLS_REJECT_UNAUTHORIZED=0` is set.

> Note for CI/Windows: the inline `VAR=… cmd` form is POSIX-shell only. If e2e
> ever runs on Windows/CI, wrap with `cross-env`, or move both vars into an
> `.env` Playwright loads, or set them in `playwright.config.ts` (CA via
> `process.env` in the config head; `VITE_HOMESERVER` via the webServer `env`
> below).

### 2. Homeserver — point the e2e dev bundle at the dev cluster

`config.ts` reads `import.meta.env.VITE_HOMESERVER`, and Vite exposes
`VITE_`-prefixed vars from `process.env`. The `npm run dev` webServer child
inherits the `test:e2e` process env, so the single `VITE_HOMESERVER=…` in the
script above already retargets the app. If you prefer to scope it explicitly to
the dev server, set it in `playwright.config.ts` instead:

```ts
webServer: [
  {
    command: "npm run dev",
    url: "http://localhost:5173",
    env: { VITE_HOMESERVER: "https://synapse.ess.test" }, // <-- add
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
  // ...widget server unchanged
],
```

(Keep the fixture's `HS_BASE` and the app's `VITE_HOMESERVER` in lockstep — both
`synapse.ess.test` — so the login token and the app's API calls hit the same
homeserver.) `reuseExistingServer` means a stale dev server from a prior run
would ignore the new env; kill any running `vite` before re-running, or run with
`CI=1`.

### Expected green path after both fixes

Node fetch trusts ess.test → `passwordLogin`/`createEncryptedRoom` succeed →
app targets ess.test → the ess.test token is accepted → `/joined_rooms` 200 →
room appears → `RoomWidget` mounts → `[pump] out capabilities …` /
`[pump] in content_loaded …` cross the bridge → widget `sendRoomEvent` →
`widget-status = "sent:<event_id>"`.

---

## Cluster/assumptions check (nothing else drifted)

| Moving part | Status |
| --- | --- |
| Synapse `/_matrix/client/versions` | 200, up to `v1.12` — healthy |
| MAS `https://mas.ess.test/` | 200 — healthy |
| Room encryption / device send | Not exercised — app never reached the room; no evidence of a crypto/send fault |
| Rendezvous TTL / MSC4108 / sliding sync | Not involved — this test uses the token-restore fixture, not QR; failure is upstream of sync |
| `widget-test/widget.ts` / `.js` | Unchanged since Step 5 (`5d50122`); not the cause |
| N1 handshake race (`docs/N1-handshake-spike.md`) | **Not triggered** — the M1 fixture sends `content_loaded` and installs with `waitForIframeLoad:true`; the pump never ran here anyway |

---

## Confidence

**High.** The network trace shows the app hitting `matrix.datanauten.de` and
getting 401s, the DOM shows an empty room list, and there are zero `[pump]`
lines — a consistent single story (wrong-homeserver token rejection upstream of
the widget), corroborated by the exact drift commit `84fadbd`. The CA half is
directly reproduced (3 commands above).

**Single check that makes it certain:** apply both fixes and re-run
`npm run test:e2e -- e2e/m1-widget.spec.ts -g "widget sends a message"
--project=chromium`; confirm (a) the test goes green with
`widget-status = "sent:<event_id>"`, (b) the trace network now shows
`synapse.ess.test/_matrix/client/v3/joined_rooms → 200`, and (c) the console
shows the `[pump] out capabilities` → `sent:` sequence. This also re-arms the
test as the verification vehicle for G2 and the G4 consent runtime check.

---

## Post-fix status (applied 2026-08-06)

Both fixes applied on branch `fix/e2e-ess-homeserver`:

- `e2e/support/ess-ca.crt` committed (the `CN=ess-ca` cert), and
  `test:e2e` now runs `NODE_EXTRA_CA_CERTS=e2e/support/ess-ca.crt playwright test`.
- `playwright.config.ts` dev `webServer` sets `env: { VITE_HOMESERVER:
  "https://synapse.ess.test" }` so the browser bundle targets the dev cluster
  (production default `matrix.datanauten.de` unchanged).

**Result:** `widget sends a message` is **green on chromium** (`sent:` in ~2s;
`joined_rooms → 200`). Both fixes confirmed. In **firefox** the session + room
list now load too (homeserver/CA fixes work for both browsers), but the test
still times out waiting for the widget's `widget-status` = `sent:` — a **separate,
firefox-specific** widget-render/send issue that was previously masked by the
homeserver 401. Not part of the ESS drift and not introduced here. Follow-up:
diagnose the firefox widget path (likely widget-open/encrypt timing, possibly
aggravated by the many un-cleaned test rooms accumulated on the test user, or a
firefox-specific iframe/wasm timing issue); needed for the CONTEXT.md "Firefox
AND Chrome" Stable bar.

---

## Firefox follow-up — root cause found (2026-08-07)

The remaining firefox `widget sends a message` failure is **not** the ESS drift
and **not** the N1 handshake timing (implementing the N1 iframe-`load` gate did
not change it). Captured via a throwaway `page.on("console"/"pageerror")` run:

- `[console:error] Cross-Origin Request Blocked: … https://synapse.ess.test/.well-known/matrix/client … (Reason: CORS header 'Access-Control-Allow-Origin' missing). Status code: 404.`
- `[pageerror] index out of bounds` — repeated. A **Rust/WASM panic in the
  vendored rust-sdk fork**, firefox-only (chromium runs the identical flow
  clean). The panic fires around homeserver setup / RoomsTab render, before any
  `[pump]` traffic — so the widget's capability request never reaches the pump,
  the consent dialog never shows, and the widget never sends.

**Assessment:** a firefox-specific wasm panic, likely downstream of firefox
handling the `.well-known/matrix/client` 404 (no CORS header) more strictly than
chromium — the SDK's server-discovery path then indexes out of bounds. This is
**fork-level** work (locate + patch the panic in `vendor/`, and/or make the app
tolerate the well-known 404), not a TS-only fix. It is the remaining blocker for
the CONTEXT.md "Firefox AND Chrome" Stable bar.

**Next steps to pin it exactly:** build the fork with debug assertions / a
`console_error_panic_hook` so the wasm panic carries a Rust backtrace (the JS
`pageerror` only says "index out of bounds"); confirm whether the panic is in
the `.well-known` discovery path by making the fixture serve a valid (or
CORS-clean) `/.well-known/matrix/client`.

### Firefox — sharpened root cause (stack captured)

Capturing the `pageerror.stack` (not just the message) relocates the cause:

```
index out of bounds
  at (…index_bg.wasm:wasm-function[11989])
  …
  at __wbg_set_onsuccess_…            ← fired from an IndexedDB request's onsuccess
  at __wbg_queueMicrotask_…
```

- Network shows `…/_matrix/client/v3/joined_rooms → 200`, so the session/homeserver
  is fine — the earlier `.well-known` CORS 404 is a **red herring**, not the cause.
- The panic fires from an **IndexedDB `onsuccess` callback inside the rust-sdk
  WASM** — i.e. in the SDK's IndexedDB store, during the restore/sync flow, and
  it is **firefox-only** (chromium runs the identical flow clean). The wasm is
  built stripped (`wasm-opt -Oz --strip-debug --strip-dwarf`), so frames are bare
  `wasm-function[N]` with no rust names.
- Consistent with the G1 reload test being **flaky** on firefox (it also touches
  the IndexedDB store): this looks like a timing/ordering-sensitive out-of-bounds
  in the store layer that firefox's IndexedDB scheduling triggers.

**This is fork-level, and pinning the exact rust line needs a symbol-preserving
build.** Concrete next step: rebuild the vendored fork WITHOUT the strip flags
(and with `console_error_panic_hook`) so `wasm-function[N]` resolves to rust
symbols and the panic carries a backtrace; then patch the offending
indexeddb-store code (or bump matrix-rust-sdk to a version that fixes it). The
rebuild (`yarn --cwd vendor bindings`, minus strip) is a heavy rust→wasm compile.

### Firefox — upstream check (2026-08-07)

Fork is `matrix-sdk-indexeddb` **0.15.0** (ref `73449f4f5`, ~2025-11). Upstream is
at **0.18.0** (2026-06). Searched matrix-org/matrix-rust-sdk issues/PRs +
CHANGELOGs:

- **No issue/PR explicitly names a "firefox IndexedDB index-out-of-bounds panic"**
  — it appears unreported upstream (worth filing).
- **0.17.0** shipped `EventCacheStore`/`LinkedChunk` IndexedDB query fixes that
  fall exactly in the suspect area (sliding sync writes event-cache chunks to
  IndexedDB, and the panic fires from an IndexedDB `onsuccess` during sync):
  - #6061 (breaking): new chunks may no longer reference not-yet-existing chunk ids
  - #5933: fixed "queries for all events in a room" (revealed by encrypted tests)
  - #6200: duplicate events across `LinkedChunk`s + a store migration
  These are plausible-but-unconfirmed fixes for our panic.
- #6329 (2026-06) adds **wasm SQLite** support for `matrix-sdk-sqlite` — a possible
  way to sidestep the IndexedDB store on wasm entirely (bigger change).

**Conclusion:** no cheap confirmed fix. Options, all non-trivial:
1. **Symbol-rebuild at the current ref** to pin the exact panicking store/function,
   then cherry-pick the matching 0.17 fix as a fork patch (targeted).
2. **Bump 0.15 → 0.18** — brings all fixes but is a large, breaking migration across
   the FFI surface + the 5 fork patches; may or may not fix it.
3. **Defer firefox** (chromium-first) and file the upstream issue.

Recommendation: (1) — confirm the store/function with a symbol build before
committing to a bump, since a blind 0.15→0.18 migration is the most expensive path
and still unconfirmed.

### Firefox — RESOLVED by the 0.17 SDK bump (2026-08-07)

Executed the 0.15 → **0.17.0** SDK bump per `docs/sdk-bump-0.17-runbook.md`
(branch `fix/firefox-sdk-bump-0.17`). The `#6061/#5933/#6200`
`EventCacheStore`/`LinkedChunk` IndexedDB fixes were the right lead: after
regenerating the vendored bindings at 0.17 (+ ubrn 0.31.0-3 / uniffi 0.31 /
`@ubjs/core` / wasm-bindgen 0.2.114), the firefox **`index out of bounds` wasm
panic is gone**.

Evidence (across four e2e runs of `e2e/m1-widget.spec.ts`):

- **Zero** `index out of bounds` occurrences in any `test-results/` artifact
  (previously it fired on every firefox run, during RoomsTab render before any
  `[pump]` traffic).
- Firefox now **renders past the exact former crash point**: the DOM snapshot shows
  `ready`, `@marcade:ess.test`, and the populated "Your rooms" list — the render
  path that used to panic in the IndexedDB `onsuccess` callback now completes.
- **chromium `widget sends a message` stays green** (`sent:` in ~3 s) — the bump did
  not regress chromium. `typecheck` + 20 unit tests also green.

**Not yet captured: a fully-green firefox `sent:`.** Two things are in the way, both
**independent of the wasm panic / the SDK bump**:

1. **ESS login rate-limit.** Repeated e2e runs throttled `@marcade:ess.test`'s login
   (`429 M_LIMIT_EXCEEDED "Too many login attempts"`), which fails the fixture's
   `passwordLogin` at setup — before the app loads — and did not clear within a ~9 min
   idle. Needs a cooled-down / less-throttled test account (or a relaxed `rc_login`
   on the ESS cluster) to re-run cleanly.
2. **A separate firefox consent-timing follow-up.** In the one run that got past
   login, firefox reached the widget path but timed out waiting for the G4
   `consent-allow` button (`getByTestId('consent-allow')`) — a downstream
   widget-mount/consent-dialog timing issue, distinct from the panic. Worth a
   dedicated look once a non-throttled account is available.

**Bottom line:** the runbook's step-8 goal — *"firefox green (no `index out of
bounds` panic) while chromium stays green"* — is met on the panic; a clean
end-to-end firefox `sent:` is pending a non-rate-limited ESS account.

### Firefox — SDK bump feasibility (2026-08-07)

Investigated the 0.15→0.18 bump on a throwaway branch (reverted; the working
0.15 build is untouched — the generated bindings were never rebuilt). Findings:

- **Build-tool wall.** The bindings are generated by `uniffi-bindgen-react-native`
  (`ubrn`) v0.29.3-1, which **hard-pins `uniffi = "=0.29.3"`**. matrix-rust-sdk
  bumped uniffi per version:
  - 0.15.0, **0.16.0** → uniffi **0.30.0** (works: patch 0001 pins it to =0.29.4,
    ubrn-compatible — the current setup).
  - **0.17.0, 0.18.0** → uniffi **0.31.0** (NOT ubrn-compatible; downgrading 0.18's
    uniffi-0.31 FFI code to 0.29.4 likely won't even compile).
- **The suspected fixes (#6061/#5933/#6200) are in 0.17.0** — i.e. behind the
  uniffi-0.31 wall. So the version that *might* fix firefox forces **also
  upgrading ubrn** to a uniffi-0.31-capable release (a second, large migration:
  new binding-generator behavior + regenerated FFI surface + app-side adaptation),
  for an **unconfirmed** fix.
- Patch status at 0.18: 0003 & 0005 apply clean; **0001, 0002, 0004 need
  regeneration** (Cargo.toml + qr_code.rs changed).
- **0.16.0** is an easy, ubrn-compatible bump (uniffi 0.30, same as today) but does
  **not** contain the 0.17 EventCacheStore fixes — so it probably won't help.

**Revised recommendation:** do NOT do a blind 0.17/0.18 bump (it's a compounded
SDK+ubrn+uniffi migration for an unconfirmed fix). Instead **symbol-rebuild at the
current ref** (0.15, no toolchain migration — just drop the `--strip` flags +
add `console_error_panic_hook`) to get the exact panicking rust function; only
then decide whether it's worth the ubrn/uniffi-0.31 migration to pull the 0.17
fix, or whether it can be patched directly on 0.15. Alternatively defer firefox
(chromium-first) and file the upstream issue.

---

## 2026-09-27 — token-restore e2e regression (`#restore` hash wiped on mount)

All `#restore`-based specs (`m1-widget` ×2, `session-restore`) failed in both
browsers with the app sitting on the login card, no error. Cause: the
address-bar sync effect added in `4cb72b6` (`replaceState` to the bare path
whenever no widget is open) runs on first mount, i.e. before the bindings are
ready and the restore effect reads `window.location.hash` — by then the hash is
gone and the effect returns early. Fix: `App.tsx` now captures the restore
params once at module load (`RESTORE_PARAMS`), so later URL rewrites can't
clobber them. Also: `smoke.spec.ts` asserted a "rust-sdk WASM bindings:" label
removed in `8f795d0`; it now checks the `bindings-status` pill.
