# N1 — Marcade Player ↔ widget-toolkit capabilities handshake stall (root-cause spike)

_Read-only investigation. No code changed. Covers issue #5: every
`@matrix-widget-toolkit` widget (NeoBoard, matrix-poll, matrix-barcamp) hangs on
"Loading…" right after the Player's Widget Driver sends its `capabilities`
request. Static analysis only._

## TL;DR

The prior "the fork advertises only widget-API `0.0.1`, so it's a version/compat
gap" hypothesis (HANDOFF.md §"Widget hosting", issue #5) is **wrong**. The fork
advertises a full, current version set including `org.matrix.msc2871`, and that is
exactly the version the toolkit needs to proceed.

The real defect is a **postMessage timing race**: the Player starts the rust
widget driver (which, for toolkit widgets, negotiates capabilities *immediately*)
at React mount time, **before the widget iframe has loaded and attached its
`message` listener**. The driver's one-shot `capabilities` request is therefore
delivered into a document that isn't listening yet and is dropped. Toolkit widgets
never send `content_loaded`, so nothing ever re-triggers the driver → permanent
"Loading…". The reference client (Element's `ClientWidgetApi`) avoids this by only
sending `capabilities` **after the iframe `load` event**; the Player omits that
gate.

Fix is **TS-only** (gate `driver.run()` on the iframe `load` event in
`src/widget/driver.ts`), ~10–15 lines. No fork patch, no version bump.

---

## 1. The handshake, as actually wired

Marcade is the **client/driver** side; the widget (NeoBoard etc.) runs
`@matrix-widget-toolkit/api`, which wraps `matrix-widget-api`'s widget-side
`WidgetApi`. The whole Widget-API state machine runs in the vendored rust-sdk
(WASM); `src/widget/driver.ts` is only a postMessage conveyor.

Intended message order (toolkit widget, `waitForIframeLoad:false`):

1. Driver → widget: `capabilities` request (action `capabilities`).
2. Widget → driver: `supported_api_versions` request (widget's `getClientVersions()`).
3. Driver → widget: `supported_api_versions` response (the advertised list).
4. Widget → driver: response to the `capabilities` request (its requested caps).
5. Driver internally: `AcquireCapabilities` → then Driver → widget:
   `notify_capabilities` (action `notify_capabilities`).
6. Widget emits `ready` → toolkit `initialize()` resolves → widget renders.

Driver-side source (all stock upstream at ref `73449f4`, unchanged by patches
0001–0005):

- `crates/matrix-sdk/src/widget/machine/mod.rs:162-183` — `WidgetMachine::new`.
  When `init_on_content_load == false` it calls `negotiate_capabilities()`
  **immediately** and returns the `capabilities` request in `initial_actions`.
- `machine/mod.rs:867-886` — `negotiate_capabilities()` sends `RequestCapabilities`
  (`to_widget.rs:84-89`, `const ACTION = "capabilities"`).
- `crates/matrix-sdk/src/widget/mod.rs:166-185` — `WidgetDriver::run()` builds the
  machine, chains `initial_actions` **first**, and `process_action` immediately
  pushes the `capabilities` string onto `to_widget_tx` (`mod.rs:199-201`).
- `machine/mod.rs:287-291` — driver answers the widget's `supported_api_versions`
  request unconditionally with `SupportedApiVersionsResponse::new()`.
- `machine/mod.rs:845-857` / `760-841` — on the widget's capabilities response the
  driver runs `AcquireCapabilities`, then sends `NotifyCapabilitiesChanged`
  (`to_widget.rs:96-106`, action `notify_capabilities`).

Player pump: `src/widget/driver.ts:35-84`. `makeWidgetDriver` (line 39),
`window.addEventListener("message", onMessage)` (line 58), then **immediately**
`void driver.run(...)` + `void pumpOut()` (lines 77-78). `RoomWidget.tsx:30-51`
calls `runWidgetPump` inside a `useEffect` at mount; the `<iframe>` (lines 52-62)
has **no `onLoad` gate**.

---

## 2. Why the "0.0.1 version gap" theory is wrong

`SupportedApiVersionsResponse::new()` — `crates/matrix-sdk/src/widget/machine/from_widget.rs:137-151`
— advertises:

```
0.0.1, 0.0.2,
org.matrix.msc2762, org.matrix.msc2762_update_state,
org.matrix.msc2871,          # ← capabilities notification (the one that matters)
org.matrix.msc3819
```

This is confirmed by the upstream unit test
`machine/tests/api_versions.rs:44-49` (same six strings). Patches 0001–0005
(`vendor/patches/`) touch uniffi/qr-login/sleep/device-id only — **not** the
widget machine — so the compiled WASM advertises exactly this list. The
`0.0.1`-only claim in `HANDOFF.md` is an imprecise reading (0.0.1 is merely the
first element of the array).

On the widget side, `matrix-widget-api@1.17.0` (installed
`node_modules/matrix-widget-api`, matches the clone) checks precisely `MSC2871`:

- `WidgetApi.ts:948-978` `handleCapabilities()` → `getClientVersions()` then
  `if (v.includes(UnstableApiVersion.MSC2871))` register a one-shot
  `notify_capabilities` listener that sets `approvedCapabilities` and emits
  `ready`; **else** emit `ready` immediately.
- `UnstableApiVersion.MSC2871 = "org.matrix.msc2871"`
  (`interfaces/ApiVersion.ts:26`) — exactly what the fork advertises.

So the version handshake **passes**, and it steers the widget into the branch that
*waits for `notify_capabilities`*. A version mismatch would make the widget go
`ready` early (no hang). The observed permanent hang is therefore *not* a version
problem — it is the widget correctly waiting for messages it never receives.

Note also: `matrix-widget-api`'s widget-side request transport has a ~1 s timeout
(`transport/PostmessageTransport.ts:130`), and `getClientVersions()` swallows
failures (`WidgetApi.ts:942-945`). So even if step 2/3 failed, the widget would go
`ready` within ~1 s — it would **not** hang. A permanent hang means step 1's
`capabilities` request never reached the widget at all.

---

## 3. The precise stall point

The widget hangs because the very first driver→widget message (`capabilities`) is
**posted before the widget's transport exists**, then dropped:

- The Player mounts `<iframe src=resolvedUrl>` and, in the same-tick `useEffect`,
  calls `runWidgetPump` → `driver.run()` (`driver.ts:77`). For toolkit widgets
  `initAfterContentLoad` is `false` (`App.tsx:106`,
  `initAfterContentLoad = p.get("waitForIframeLoad") !== "false"`; the NeoBoard
  registration sets `waitForIframeLoad:false`, `scripts/neoboard-e2e-setup.sh:45`).
- `init_on_content_load == false` ⇒ the machine emits `capabilities` at
  construction (`machine/mod.rs:179-180`) and `pumpOut` posts it to
  `iframe.contentWindow` **right away**.
- At that instant the NeoBoard bundle has not finished loading/executing, so its
  `matrix-widget-api` transport has **not** run `transport.start()`
  (`PostmessageTransport.ts:146-149`) and there is no `message` listener.
  `postMessage` does not queue for a not-yet-loaded document, so the request is
  lost.
- NeoBoard finishes loading → toolkit `initialize()` runs
  `requestCapabilities(...)` + `matrixWidgetApi.start()` and `await ready`
  (`matrix-widget-toolkit/packages/api/src/api/WidgetApiImpl.ts:235-269`). It now
  waits for a `capabilities` request that already came and went.
- Toolkit widgets **never** send `content_loaded` (there is a `sendContentLoaded`
  in `matrix-widget-api` `WidgetApi.ts:374`, but **no caller anywhere in
  `@matrix-widget-toolkit`** — grep-confirmed), so nothing re-triggers the driver.
- The driver's pending `capabilities` request times out internally after 10 s
  (`machine/mod.rs:167-168`) and is **not** re-sent. → permanent "Loading…".

This is exactly the race that `waitForIframeLoad` exists to prevent. The reference
client only begins capability negotiation from the iframe `load` handler:

- `matrix-widget-api/src/ClientWidgetApi.ts:339-355` `onIframeLoad()`:
  `waitForIframeLoad === true` → `beginCapabilities()` on load;
  `=== false` → wait for the widget's `content_loaded`, then `beginCapabilities()`.
  In **both** branches `beginCapabilities()` (which sends the `capabilities`
  request) runs **only after the iframe `load` event** — never before.

The Player has no equivalent gate: it starts the rust driver at React mount, so the
capabilities request outruns the widget. The rust `WidgetDriver` has no concept of
an iframe `load` event (it was written for native/Element-Call hosting), so this
timing guarantee has to be supplied by the Player's TS layer — and currently isn't.

### Why the fixture and "simple" widgets work

The m1 test fixture is opened with `waitForIframeLoad` **unset** ⇒
`initAfterContentLoad = true` (`App.tsx:102-107`) ⇒ `init_on_content_load = true`
⇒ the machine sends **nothing** at construction (`machine/mod.rs:179-180`) and
instead negotiates only after it receives `content_loaded`
(`machine/mod.rs:293-300`). The fixture sends `content_loaded` from its own code
*after* its transport is listening, so `capabilities` is delivered while the widget
is ready. Toolkit widgets can't use this path because they never send
`content_loaded` — which is why only they hit the race.

---

## 4. Root cause

**A driver→widget message-ordering race in the Player's TS pump, not a
widget-API version incompatibility.**

- Driver side: `src/widget/driver.ts:77` starts `driver.run()` at mount;
  `src/widget/RoomWidget.tsx:30-51` provides no iframe-`load` gate; for toolkit
  widgets `src/App.tsx:106` sets `initAfterContentLoad=false`, so
  `crates/matrix-sdk/src/widget/machine/mod.rs:179-180` emits the `capabilities`
  request immediately.
- Widget side: `matrix-widget-api/src/ClientWidgetApi.ts:339-355` shows the
  contract — capabilities must be sent only after iframe `load`. The toolkit never
  sends `content_loaded` (no `sendContentLoaded` caller in
  `@matrix-widget-toolkit`), and `matrix-widget-api/src/WidgetApi.ts:958-966` then
  blocks on `ready` waiting for a `notify_capabilities` that never comes because the
  handshake never started.

---

## 5. Confidence

**High** that the iframe-load timing race is the cause. It is consistent with every
observation: the fork *does* advertise `MSC2871` (so the version theory can't be
it); the widget-side request timeout (~1 s) rules out a "silent version-response
drop" as a *permanent* hang; toolkit widgets uniquely lack `content_loaded`; the
fixture (content-loaded path) works; and the reference client's `onIframeLoad`
codifies exactly the gate the Player is missing.

**Single empirical check to make it certain** — capture the live trace via the
existing `onTraffic` hook (`RoomWidget.tsx:43-47` already logs `[pump] in|out
<action>`; `driver.ts:28,55,66` feed it). Open a NeoBoard widget and read the
console:

- **Prediction (confirms root cause):** the trace shows `[pump] out capabilities`
  and then **nothing** — no `[pump] in supported_api_versions`. The widget never
  reacts because it never received the request.
- If instead you see `out capabilities → in supported_api_versions → out
  supported_api_versions → in <capabilities response>` and then it stalls with **no
  `out notify_capabilities`**, the timing race is *not* the (whole) cause — see
  fallback (1).

A zero-instrumentation corroboration: add a throwaway `iframe.addEventListener
("load", () => console.log("iframe loaded"))` in `RoomWidget` and confirm
`[pump] out capabilities` is logged *before* `iframe loaded`.

---

## 6. Fix plan

**Where:** `src/widget/driver.ts` (with a trivial assist from `RoomWidget.tsx` if
desired). **TS-only. No `vendor/patches/` change. No version-string edit.**
**Size:** ~10–15 lines. **Risk:** low.

Gate the driver start on the iframe `load` event, mirroring
`ClientWidgetApi.onIframeLoad`. The inbound `message` listener and the `pumpOut`
recv loop can be wired up early (so no widget message is missed); only
`driver.run()` — which is what emits the immediate `capabilities` request for
`init_on_content_load=false` widgets — must wait for load:

```ts
// src/widget/driver.ts, replacing the unconditional `void driver.run(...)`
const startDriver = () => void driver.run(room, { acquireCapabilities: (c) => c });
window.addEventListener("message", onMessage);
void pumpOut();                                   // recv loop is safe to start now
if (iframe.contentDocument?.readyState === "complete") {
  startDriver();                                  // already loaded (e.g. cached)
} else {
  iframe.addEventListener("load", startDriver, { once: true });
}
// remember to removeEventListener("load", startDriver) in the disposer
```

Rationale for the exact mapping: the reference contract for toolkit widgets is
`waitForIframeLoad=true → beginCapabilities() on load`. The rust equivalent is
`init_on_content_load=false` (negotiate immediately) **plus** calling `run()` on
the iframe `load` event. `App.tsx:106` already yields `initAfterContentLoad=false`
for these widgets, so only the missing load-gate needs to be added. The gate is
harmless for the `content_loaded` path too (the fixture): `run()` simply starts a
few ms later and then still waits for `content_loaded`. So apply the gate
unconditionally for all widgets.

(Optional hardening, out of scope for the fix: register toolkit widgets with the
spec-correct `waitForIframeLoad:true` rather than `false` in
`scripts/neoboard-e2e-setup.sh:45`. With the load-gate in place either value works,
because `init_on_content_load=false` + load-gate reproduces the reference
`waitForIframeLoad=true` behavior. Not required.)

---

## 7. Fallback hypotheses (if the trace disproves §4)

1. **`acquire_capabilities` FFI callback stalls on WASM (secondary hang after
   step 4).** `notify_capabilities` is produced only after the `AcquireCapabilities`
   Matrix-driver request resolves, and that request is serviced by
   `bindings/matrix-sdk-ffi/src/widget.rs:414-428`
   (`CapabilitiesProviderWrap::acquire_capabilities`), which on WASM dispatches
   through `get_runtime_handle().spawn_blocking(...).await.unwrap()` — a hand-written
   shim (`bindings/matrix-sdk-ffi/src/runtime.rs:38-107`,
   `spawn_blocking → spawn(async { func() })`) and an `.unwrap()` that traps if the
   spawned task errors (`widget.rs:427`). This is the **only** handshake step that
   crosses the tokio-runtime abstraction; the `supported_api_versions` and
   `capabilities` exchanges don't. **Disprove/confirm:** the onTraffic trace — if it
   reaches `in <capabilities response>` but never logs `out notify_capabilities`,
   this is the cause. **Fix if so:** a fork patch `vendor/patches/0006-...` giving
   `acquire_capabilities` a `#[cfg(target_family = "wasm")]` variant that calls the
   callback synchronously (`self.0.acquire_capabilities(caps.into()).into()`, no
   `spawn_blocking`, no `unwrap`). ~15 lines. Static reading suggests the shim's
   `RemoteHandle`-backed `JoinHandle` (`matrix-sdk-common/src/executor.rs:113-144`)
   is actually sound, so this is a lower-probability secondary, not the primary.

2. **Outbound origin mismatch in strict mode.** `driver.ts:63` posts to
   `expectedOrigin ?? ""`; an empty-string `targetOrigin` throws in `postMessage`.
   In the documented e2e setup origins line up (widget `:5283`, resolvable), so this
   is unlikely there, but a mis-derived `widgetOrigin(resolvedUrl)`
   (`src/widget/origin.ts:10-16`) would drop **all** outbound messages. **Disprove:**
   the trace would show `[pump] dropped` entries, or `out capabilities` would never
   appear at all (contradicting the issue statement that it is sent). Rank: low.

widgetId consistency was checked and is **not** a factor: the `widgetId` passed to
`makeWidgetDriver` equals the `?widgetId=` URL param in both open paths
(`App.tsx:102-107` and `207-216`, both feeding `resolveWidgetUrl` and the driver the
same id), so neither side drops the other's messages on
`PostmessageTransport.ts:178-188`.
