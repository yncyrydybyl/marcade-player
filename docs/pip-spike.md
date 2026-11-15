# PiP spike — popping a Widget out as an always-on-top window

_Research spike, 2026-09-26. No product code changed. Question: can the Player,
which runs Widgets in cross-origin sandboxed iframes, "pop out" a Widget so it
floats over the desktop (or over other apps on mobile), stays on top while the
user works elsewhere, remains **fully interactive**, and keeps its Widget-API
channel to the Player's Driver? Scope requested: pure web first; desktop wrapper
and native mobile shells acceptable long-term; Linux (GNOME, KDE, tiling WMs),
macOS, Windows, Android, iOS._

_Method: eight parallel research agents. Four read primary sources on the web
(specs, standards positions, bug trackers, vendor docs, local Element checkouts);
three read the engine sources from full depth-1 clones taken that day (Chromium
`379c68974dd6`, Firefox 159.0a1 `c32abda0`, WebKit `8a38069dceb9`, under
`~/projects/browser-src/`); one ran an empirical prototype in Chrome 154,
Chromium 149 and Firefox 156 on this GNOME 50 / Wayland machine. The eight raw
reports with every source link and `path:line` citation are in
[`docs/pip-spike/`](./pip-spike/); the prototype is in
[`docs/pip-spike/proto/`](./pip-spike/proto/). This file is the synthesis._

---

## TL;DR

1. **Yes, on desktop Chrome/Edge/Opera (116+) and Firefox (151+) — via the
   Document Picture-in-Picture API.** It is the only web API that yields an
   always-on-top, script-driven, fully interactive window. The PiP window may
   contain cross-origin iframes (spec text, verified in both engines and
   empirically). Safari/WebKit has no implementation and Apple proposed an
   "oppose" position in April 2026. No mobile browser ships it (Chrome for
   Android has it in tree, gated to Android 17 desktop-mode).
2. **The live Widget iframe cannot be moved into the PiP window; it always
   reloads.** Verified in all three browsers: cross-document `appendChild`
   destroys and recreates the frame, and `Node.moveBefore()` throws
   `HierarchyRequestError` cross-document. No proposal exists to change this.
   So "pop out" means: open the PiP window, **create a fresh iframe there**,
   and let the Widget re-handshake with the Driver. Moving back reloads again.
3. **The Driver keeps working with a one-line change of topology.** Inside the
   PiP window the Widget's `window.parent` is the PiP window, which is
   same-origin with, and fully scriptable from, the Player tab. The pump must
   listen for `message` on the PiP window instead of the tab window;
   `iframe.contentWindow.postMessage` from the tab still works, `sandbox` and
   `allow` are honoured, camera/mic delegation stays intact (all verified).
4. **"Always on top" is delivered by the browser only on Windows, macOS and
   X11.** On native Wayland — which is what Chrome 140+ and Firefox 121+ use by
   default, including on this machine — neither browser sends any keep-above
   request; GNOME/Mutter offers no protocol for it, so the PiP window is an
   ordinary window. KDE Plasma 6.5+ has an experimental `xx-pip-v1` role that
   only Firefox uses, and only for video PiP. Users must pin the window
   themselves (Alt+Space → "Always on Top", KWin rules, GNOME extensions,
   PaperWM scratch layer) or run Chrome under XWayland. A native wrapper does
   **not** escape this: Tauri, Electron, Qt and Wails all document
   always-on-top as a no-op on Wayland.
5. **Mobile: nothing interactive floats over other apps from the web.** Android
   system PiP and iOS `AVPictureInPictureController` are display-only by OS
   design (that is exactly what Element X does for calls). Interactive floating
   on Android exists only for native shells via **Bubbles** (Android 11+) and,
   since Android 17, user-initiated **App Bubbles**; on iOS there is no
   interactive over-other-apps surface at all.
6. **Recommendation:** ship a pure-web "Pop out" on Document PiP with a fresh
   iframe and a rebound Driver (progressive enhancement, feature-detected),
   fall back to an Element-style in-page floating panel elsewhere, document the
   Wayland pinning workarounds, and only consider Electron (not Tauri) if a
   desktop wrapper is ever needed. On mobile, plan for Android Bubbles in a
   native shell; treat iOS as display-only.

---

## 1. The Player's constraints that shape the answer

- The Widget runs in `<iframe sandbox="allow-forms allow-popups
  allow-popups-to-escape-sandbox allow-same-origin allow-scripts
  allow-presentation allow-downloads" allow="camera; microphone; autoplay;
  encrypted-media; display-capture; clipboard-write; screen-wake-lock;
  speaker-selection">` (`src/widget/RoomWidget.tsx`).
- The pump (`src/widget/driver.ts`) listens on the tab `window`, drops any
  `message` whose `event.source !== iframe.contentWindow`, validates the origin,
  and replies with `iframe.contentWindow.postMessage`. The Widget-API state
  machine lives in the rust-sdk driver (ADR 0004/0009). Remounting the iframe
  and re-running the handshake is already a supported flow (the two-pass
  consent flow keys the iframe on `phase`), and consent is cached per
  origin+widgetId, so a re-handshake after pop-out is silent.
- The Widget side (matrix-widget-api `PostmessageTransport`) posts to
  `window.parent` and only checks `ev.origin` (when strict); it does not check
  `event.source`, so the Player may keep sending from the tab realm.
- ~~matrix-widget-toolkit Widgets (NeoBoard, BarCamp) refuse viewports under
  about 600 px tall ("Mobile clients are not supported"), which matters for
  PiP window sizing (§4).~~ **Corrected 2026-10-22: false.** The toolkit never
  measures the viewport — NeoBoard was verified running in a 500×186 frame. Its
  "Mobile clients are not supported" screen is a handshake-failure screen with a
  misleading name, shown when the client substituted `$matrix_room_id` but
  `widgetId`/`parentUrl` never arrived usable. There is no height floor to size
  a PiP window against; §4.3 below was derived from this and is wrong too.

## 2. What the web platform offers

Full detail and ~70 sources: [`01-web-platform.md`](./pip-spike/01-web-platform.md).

| Browser | Document PiP (`documentPictureInPicture.requestWindow`) | Interactive | Always-on-top delivered by browser | Video PiP (`requestPictureInPicture`) |
|---|---|---|---|---|
| Chrome / Edge / Opera desktop | Yes, since 116 / 116 / 102 (2023) | Yes | Win, macOS, X11: yes. Native Wayland: **no** | Yes |
| Firefox desktop | **Yes, since 151 (2026-05-19)**, pref `dom.documentpip.enabled`, on by default (verified in 156) | Yes | Win, macOS, X11: yes. Native Wayland: **no** | Yes, since 153 |
| Brave / Vivaldi | Chromium-inherited, not verified in a build | — | as Chrome | as Chrome |
| Safari macOS / iOS | **No**. WebKit standards-positions #41 open since 2022; Apple proposed "oppose" 2026-04-23 ("no OS-level primitive for always-on-top windows with arbitrary interactive content") | — | — | Video only (system PiP) |
| Chrome for Android | Not shipped (chromestatus). In tree: `DocumentPictureInPictureActivity` pins via Android 17 `WINDOWING_LAYER_PINNED`, enabled only for the desktop-Android form factor | — | — | Video only (Android system PiP) |
| Firefox Android, Samsung Internet, Android WebView | No | — | — | Partial / none |

Other options examined and ruled out for always-on-top: `window.open`
(no such feature in any browser; Chromium has a `WindowOpenAlwaysOnTop` runtime
flag at status "test" with the browser delegate hard-coded to `false`), Window
Management API (multi-screen placement only), Web App Manifest
`display_override` (no PiP value), Isolated Web Apps (only `unframed` and a
ChromeOS-only `window.setShape()`), browser extensions (`chrome.windows`
`alwaysOnTop` is read-only; Chrome Panels removed in Chrome 54; W3C WebExtensions
CG #443 open and opposed by Safari; Firefox `alwaysontop` window feature is
chrome-privileged). Video PiP fed by `canvas.captureStream()` floats
everywhere including Safari, but only Media Session buttons reach the page and a
cross-origin iframe cannot be drawn to a canvas, so it is neither interactive
nor applicable to third-party Widgets.

Standards outlook: Mozilla position positive (closed 2025-08-20, shipped);
WebKit heading to oppose; not in Interop 2026; Document PiP will not become
Baseline while Safari refuses.

## 3. Empirical results on this machine

Protocol, logs and screenshots: [`05-empirical-chrome-test.md`](./pip-spike/05-empirical-chrome-test.md).
Setup: two origins (`127.0.0.1:8781` host, `localhost:8782` widget), the exact
Player sandbox/allow attributes, driven by Playwright (Chromium 149), CDP
(Chrome 154 Flatpak) and a hand-written WebDriver BiDi client (Firefox 156).
Identical semantics in all three:

| Test | Result |
|---|---|
| A. `pipWin.document.body.appendChild(existingIframe)` | Iframe **reloads** (load counter 1→2, old instance fires `pagehide`/`unload`, new instance id). Moving back reloads again. |
| A. Widget's `window.parent` after move | Is the PiP window. Heartbeats stop arriving at the tab listener and arrive at `pipWin.addEventListener('message')`. |
| A. Host → widget | `iframe.contentWindow.postMessage` from the tab still delivered; widget sees `ev.source` = tab window (not its parent). Fine for matrix-widget-api, which does not check `source`. |
| A/B. `sandbox` and `allow` inside PiP | Enforced: `alert()` blocked (no `allow-modals`), top navigation blocked, `window.open` works (`allow-popups`), camera/mic `permissions.query` = `prompt`, `enumerateDevices` works, Permissions-Policy `camera` allowed. |
| B. Fresh iframe created in `pipWin.document` | Clean: one load, `parent === pipWin`, plumbing works both ways. **This is the pattern to use.** |
| C. `pipWin.document.body.moveBefore(iframe, null)` | `HierarchyRequestError` in Chrome ("State-preserving atomic move cannot be performed on nodes participating in an invalid hierarchy") and Firefox ("Different root node"). Same-document `moveBefore` does not reload; same-document `appendChild` does. |
| E. What the widget sees in PiP | `referrer ""`, `ancestorOrigins [hostOrigin]`, `parent === top`, `top.location` → SecurityError; `pipWin.opener === host`, `pipWin.origin` = host origin, URL `about:blank`. |
| E. Lifecycle | Opener navigation closes the PiP (`pagehide` + `unload` on `pipWin`); `pipWin.close()` fires `pagehide`. Tab switch does not close it. |
| Firefox 156 | `documentPictureInPicture` present by default; `requestWindow` without a click → `NotAllowedError`; honoured the requested 400×300. |
| Chrome 154 size | Opened at about 856×622 CSS px although 400×300 was requested. Observed, unexplained (bounds cache or fractional scale 1.6 suspected). |
| Wayland | Chrome 154 and Firefox 156 run on **native Wayland** here (no XWayland windows). Mutter 50.4 advertises `xdg_toplevel_tag_manager_v1`; **neither browser binds it**. The PiP toplevel is a plain `xdg_toplevel` (`set_app_id("google-chrome")`, `set_title`, min/max size) with no keep-above or tag request. GNOME Shell introspection is locked down, so on-top state could not be read directly; the protocol log leaves no path by which it could be on top. |

## 4. Hard limits from the engine sources

Citations: [`06-chromium-source.md`](./pip-spike/06-chromium-source.md),
[`07-firefox-source.md`](./pip-spike/07-firefox-source.md),
[`08-webkit-source.md`](./pip-spike/08-webkit-source.md).

| Aspect | Chromium (HEAD 2026-09-26) | Firefox (159 nightly) | WebKit |
|---|---|---|---|
| Who may call `requestWindow` | Outermost main frame only (renderer check + browser `ReportBadMessage`); secure context; not from a PiP window; opener URL must be https/localhost/file/chrome/extension/isolated-app | Top-level only, not from a PiP | No API |
| Activation | Transient user activation **or** a scoped token from a Media Session `enterpictureinpicture` handler (auto-PiP) | Transient activation, consumed | — |
| How many | Manager is a process-wide singleton: opening a second Document PiP anywhere closes the first | One per opener page; different tabs may each own one | — |
| PiP document | `about:blank` aliasing the opener's origin; has `window.opener`; opener base URL; **fresh default Permissions-Policy** (opener header not inherited); `display-mode: picture-in-picture` | Same model, real `browser.xhtml` window with chrome hidden; URL bar frozen to opener URL | — |
| Iframes in PiP | Allowed, cross-origin OK; navigation guards watch only the PiP main frame; sub-frames may navigate freely | Not blocked; user-activation code anticipates cross-origin subframes; no in-tree test | — |
| Size | Min inner 240×52 (Android 220×220); site request clamped to **25 % of display area**; user resize to 80 %; default = work area / 5, square | Min 240×50, default 400×300, max 80 % of screen | — |
| Position | `moveTo`/`moveBy` no-ops; placement bottom-right, skipped on Wayland (no global coordinates) | `moveTo` refused with console warning | — |
| Other restrictions | No fullscreen inside PiP (also for iframes); `beforeunload` ignored; `resizeTo/By` need activation; user activation shared with opener both ways; opener exempt from render throttling | Same set; fullscreen denied; opener kept "active" | — |
| Lifetime | Closes on opener cross-document navigation or destruction, on PiP main-frame navigation, or when another PiP opens. Not on tab switch | Same | — |
| Moving an iframe | `moveBefore` requires same shadow-including root; adopt/append detaches and reloads (`SECURITY_CHECK` guarantees a frame never survives). Only `<video>` gets a jankless opener⇄PiP move | Same reload behaviour (verified empirically) | `moveBefore` implemented but off by default and same-root only; adoption disconnects and re-navigates the frame |
| Always-on-top implementation | `z_order = kFloatingWindow` + `visible_on_all_workspaces`: Windows `HWND_TOPMOST`; macOS `kCGFloatingWindowLevel` + CanJoinAllSpaces (no `FullScreenAuxiliary`, so hidden behind full-screen apps); X11 `_NET_WM_STATE_ABOVE` + all desktops; **Wayland: store-only no-op** (crbug 374244479), no toplevel-tag, generic app-id | `CHROME_ALWAYS_ON_TOP`: Windows `HWND_TOPMOST`; macOS `NSFloatingWindowLevel` (only *media* PiP gets NonactivatingPanel + FullScreenAuxiliary); GTK `gtk_window_set_keep_above` (X11 only); Wayland `xx-pip-v1` role bound and implemented **but gated to media PiP**, Document PiP gets nothing | Only video PiP, presented by macOS `PIP.framework` / iOS AVKit as a video layer. **WebKitGTK/WPE have no PiP at all** (relevant for Tauri on Linux) |
| Auto-PiP | On tab deactivation if https, top frame registered `enterpictureinpicture`, and (media playing with engagement) **or live camera/mic capture in the tab**; first time shows an Allow/Block overlay | Pref off by default (video only) | Media Session `enterpictureinpicture` "not supported at present" |
| Android | Blink flag off except desktop-Android; `DocumentPictureInPictureActivity` needs SDK 37 (Android 17); WebView disabled | Both PiP APIs compiled off | — |

Note on Firefox: 151 shipped without `disallowReturnToOpener`; the option is
wired on main (159), so it is coming.

## 5. The OS layer: who can actually keep a window on top

Full compositor table and verification recipe: [`02-desktop-os.md`](./pip-spike/02-desktop-os.md).

| Platform / compositor | App-requestable always-on-top? | Chrome/Firefox Document PiP on top? | User lever |
|---|---|---|---|
| Windows 10/11 | Yes (`HWND_TOPMOST`) | Yes | PowerToys "Always On Top" |
| macOS | Yes (`NSWindow.level = .floating`) | Yes, but not over other apps' full-screen Spaces (no `FullScreenAuxiliary`; GoogleChromeLabs #57 open since 2020) | Third-party tools |
| Linux X11 / XWayland (Xfce, Cinnamon, KWin-X11, i3, ...) | Yes (`_NET_WM_STATE_ABOVE`) | Yes | WM menu |
| **GNOME / Mutter Wayland** (46–50) | **No.** No protocol; Mutter refuses layer-shell; `xdg_toplevel_tag_v1` since GNOME 49 only for size/position memory; no `xx-pip`; issue #1258 open since 2020 | **No** | Alt+Space → "Always on Top" (bind `toggle-above`); extensions "PiP on top" (matches video PiP title only), "GNOME Window Rules" (regex, can catch Document PiP), PaperWM winprop `scratch_layer: true`; or `--ozone-platform=x11` |
| KDE Plasma 6 / KWin Wayland | Only via `xx-pip-v1` (6.5+, env `KWIN_WAYLAND_SUPPORT_XX_PIP_V1=1`), used by Firefox media PiP only | No, unless a window rule | Window Rules: "Keep above", match on class/title/**tag** (6.4+) |
| Sway 1.12 / Hyprland / labwc / river / niri | No (rules only) | No | `for_window ... floating enable, sticky enable`; Hyprland `float`/`pin` (title-match flakiness reported) |
| COSMIC | No | No | Per-window "Sticky" toggle |

The protocol situation: `xdg-shell` has no above state. `xdg_toplevel_tag_v1`
(wayland-protocols 1.43) is an identity hint for compositor rules, not a
stacking request, and neither Chrome 154 nor Firefox 156 sets it.
`xdg-pip`/`xx-pip-v1` (wayland-protocols MR !132, opened 2021-12-22, still
open, last activity 2026-08-18) is the real PiP role; only KWin implements it,
only Firefox speaks it, only for video. Flatpak vs native changes nothing
(Wayland socket passes straight through). A desktop wrapper inherits exactly
these limits: Tauri/tao (docs-only fix, 2025-08), Electron ("Not supported on
Wayland", 2026-06), Wails, Qt (`WindowStaysOnTopHint` ignored on Plasma
Wayland), Flutter `window_manager` all cannot self-grant keep-above; the only
escape hatches are XWayland or `wlr-layer-shell` (KDE/wlroots only, never GNOME).

## 6. Mobile

Full report: [`03-mobile.md`](./pip-spike/03-mobile.md).

| Platform | Mechanism | Interactive | Reachable from a web app | Notes |
|---|---|---|---|---|
| Android (web) | Video PiP only (Chrome 105+) | No | Yes | Document PiP not shipped; in Chromium tree for Android 17 desktop mode only |
| Android shell | Activity PiP (`enterPictureInPictureMode`) with a WebView | **No** (no input focus; ≤3 `RemoteAction`s) | No | What Element X Android and legacy Element Android do for Element Call; legacy Element restricts widget PiP to Element Call only |
| Android 11+ shell | **Bubbles** (`BubbleMetadata` on a conversation notification, `allowEmbedded` + `resizeableActivity`) | **Yes** (a real Activity, WebView fine) | No | Natural fit: "bubble this room's widget"; user opts in per conversation |
| Android 17 | **App Bubbles** (user long-presses launcher icon; Bubble Bar on large screens) and **Desktop Interactive PiP** (pinned windowing layer, desktop mode / external displays, `USE_PINNED_WINDOWING_LAYER`) | Yes | App Bubbles: yes indirectly (a Chrome/PWA window can be bubbled) | No new API for App Bubbles; iPiP API surface not yet fully documented |
| Android 6+ shell | `SYSTEM_ALERT_WINDOW` overlay + WebView (Telegram's floating player) | Yes | No | Google says not to use it for PiP; tightened in Android 12/15; user must grant "Display over other apps" |
| iOS (web) | Video PiP only (Safari 14+); broken in Home Screen web apps (WebKit bug 303885) | No | Yes | WebKit has no Document PiP and is heading to "oppose" |
| iOS shell | `AVPictureInPictureController` with video-call content source (Element X iOS re-parents the `WKWebView` into the PiP view controller) or `AVSampleBufferDisplayLayer` snapshots | **No** ("does not receive touch events"; play/pause/skip only) | No | Non-video PiP apps exist on the App Store but agencies report rejections; treat as review risk |
| iPadOS 26 | Second `UIWindowScene` in windowed mode / Stage Manager | Yes | Safari windows too | Only within the multi-window arrangement, not over full-screen apps; Slide Over removed |
| iOS | `UIWindow` overlays, Live Activities, interactive widgets | App-internal / buttons only | — | Not a surface for a Widget |

Cross-platform shells (Capacitor, React Native, Flutter `fl_pip`) wrap only the
OS PiP above, so they add nothing interactive.

## 7. Alternative stacks, ranked

Full comparison: [`04-alternatives-prior-art.md`](./pip-spike/04-alternatives-prior-art.md).

| Rank | Stack | Verdict |
|---|---|---|
| 1 | **Pure web: Document PiP hosting a fresh Widget iframe** | Ship first. Zero install, interactive, same engine as the tab. Reload on pop-out unavoidable. Wayland on-top is user-dependent. |
| 2 | **Electron wrapper** | Best wrapper for this workload: Chromium engine (identical WASM/WebRTC/crypto), `BrowserWindow({alwaysOnTop})`, macOS `type: 'panel'` floats over full-screen apps, `setWindowOpenHandler` keeps `window.opener` so the Driver relay is trivial, `executeJavaScript(code, true)` bypasses gesture rules. Document PiP itself is unavailable inside Electron (issue #39633 open). Wayland: no. |
| 3 | Tauri v2 | Linux uses WebKitGTK: no PiP at all, WebRTC off by default, stability complaints; windows have no `window.opener`, so the relay needs Tauri events or a second client. Choose only if binary size or Rust integration outweighs Linux media fidelity. |
| 4 | Native mobile shells | Android: Bubbles for interactive floating; Activity PiP for a non-interactive mini view. iOS: display-only. |
| 5 | Wails / Neutralino / Flutter / MAUI / Qt WebEngine / CEF | Nothing Electron or Tauri lacks; same Wayland limit; weaker ecosystems. |
| — | Browser extension | Cannot create always-on-top windows; only strips `X-Frame-Options`/CSP, which Widgets do not need. |
| — | PWA / Isolated Web App | No always-on-top API; Document PiP applies as in a tab. |

Prior art with interactive content in Document PiP: Google Meet (auto-PiP on
tab switch and screen share), Spotify miniplayer (React portal, replaced a
canvas hack), TikTok, Jitsi Meet (shipped 2026-09-02; for IFrame-API embeds the
**host page** opens the PiP on request from the iframe, portals a new React tree
in, and re-forwards video over an `RTCPeerConnection` — it never moves the
iframe), extensions Pop-Upz and CompanionWindow (new `<iframe src=thirdparty>`
inside PiP). Nobody moves an existing iframe.

## 8. Matrix ecosystem prior art

- **Element Web's "PiP" is in-page.** `PersistedElement` renders the Widget
  iframe once into a body-level container and repositions it with CSS
  transforms, so the iframe never moves in the DOM and never reloads; the
  draggable `PipContainer`/`WidgetPip` tile is the same trick. That is the
  right fallback for browsers without Document PiP.
- **`m.always_on_screen`** (matrix-widget-api `MatrixCapabilities.AlwaysOnScreen`,
  `set_always_on_screen` action) means "keep my tile mounted and visible inside
  the client while the user views another room". It appears in no MSC file and
  says nothing about OS windows. No MSC describes detached/pop-out/PiP Widgets.
- **Element Web's "Pop out" button** opens the Widget URL alone in a new tab
  with `noopener`; the Driver is not carried over. Widgets can hide it with
  `io.element.requires_client`.
- **Element Call** has an in-page `PipLayout` only; no `documentPictureInPicture`
  usage in element-web or element-call (GitHub code search, 2026-09-26);
  element-call #1229 "pop out video tiles" open since 2023.
- **Element Desktop (Electron)** sets no `alwaysOnTop` anywhere and denies
  `window.open`.
- **Element X Android/iOS** use OS PiP of the call WebView (non-interactive);
  Element X iOS re-parents the live `WKWebView` into
  `AVPictureInPictureVideoCallViewController`; the web app is asked for a
  compact layout via `controls.enablePip()`.
- Discord Activities expose `setConfig({use_interactive_pip})`, an in-client
  interactive PiP of the Activity iframe — the closest analogue to Element's
  in-page PiP. Teams desktop, Slack huddles, Zoom use native/Electron
  always-on-top windows; Teams web has Document PiP on its roadmap for Oct 2026.

## 9. Design for the Player

### 9.1 Pop-out flow (Document PiP, pure web)

1. **Trigger in Player chrome, not in the Widget.** `requestWindow()` is
   refused from any iframe; the Widget cannot pop itself out. The Player's
   widget header gets a "Pop out" button. (A Widget-initiated request could be
   supported later: a click inside the iframe activates the ancestor window
   too, and transient activation lasts a few seconds, so a custom
   `fromWidget` action handled promptly should work — to verify.)
2. **Call `requestWindow` synchronously in the click handler**, before any
   `await`; async work first loses the activation (Pop-Upz and the Chrome docs
   both hit this).
3. **Request a usable size.** ~~Toolkit Widgets need about 600 px of height.~~
   (Corrected 2026-10-22 — there is no such floor; see §1.) Pick a size from
   what the widget is actually for, not from a non-existent minimum. Chromium
   clamps the site request to 25 % of the display area (e.g. about 900×600 on a
   1800×1200 CSS-px display, only 437×600 on a 1366×768 laptop); the user can
   then resize up to 80 %. Firefox honours the request up to 80 % of the screen.
4. **Build a fresh iframe in `pipWindow.document`** with the same `SANDBOX`,
   `IFRAME_ALLOW`, `referrerPolicy` and `src`; copy the Player's stylesheets
   (`document.styleSheets` loop, as Spotify/Chrome docs do); set
   `pipWindow.document.title` to something distinctive (see §9.3).
5. **Rebind the pump.** `runWidgetPump` needs two extra parameters: the window
   to listen on (`pipWindow`) and the iframe in that document. The
   `event.source === iframe.contentWindow` filter and the origin check stay as
   they are; sending from the tab realm is fine because the Widget side does
   not check `event.source`. Abort the in-tab driver, start the PiP one — the
   existing remount path (`phase` key, `AbortController`) already does this.
6. **Replace the in-tab slot with a placeholder** ("Popped out — click to bring
   back"). Do not keep two live iframes: two Drivers on one Widget was the
   "FnOnce called more than once" crash (G6).
7. **Return path.** On `pipWindow` `pagehide` (close button, "back to tab",
   opener navigation, second PiP opened) re-create the iframe in the tab and
   re-run the pump. That is the second reload; the Widget's state must live in
   room state or on its server, which is true for NeoBoard/BarCamp/Element Call.
8. **Feature-detect**, never UA-sniff: `"documentPictureInPicture" in window`.
   Elsewhere (Safari, mobile) offer the in-page floating panel (Element's
   `PersistedElement` pattern: fixed container plus CSS positioning, so the
   iframe never moves).
9. **Keep the Player an SPA.** Any cross-document navigation of the tab closes
   the PiP; `pushState` is fine.

### 9.2 Nice-to-haves once the basics work

- **Auto pop-out for call Widgets on tab switch** (Chrome): register a
  top-level `navigator.mediaSession.setActionHandler("enterpictureinpicture",
  ...)` that opens the PiP; Chrome fires it on tab deactivation when the tab
  has live camera/mic capture (the Widget iframe's `getUserMedia` counts, it is
  per-WebContents) with no engagement or Safe-Browsing check. Firefox has no
  equivalent.
- **Ask the Widget for a compact layout** the way Element X does
  (`controls.enablePip()` for Element Call) — a Player-side convention, no MSC
  needed yet.
- **`disallowReturnToOpener: false`** (default) keeps the "back to tab" button;
  fine for us.

### 9.3 Wayland: what the Player can and cannot do

The Player cannot make the window stay on top on GNOME or KDE Wayland; nobody
can from inside the browser today. What it can do:

- Give the PiP window a **stable, distinctive title** (Chrome's PiP toplevel
  title followed the page title in the test: `set_title("host")`) so that KWin
  window rules, the GNOME "Window Rules" extension or a PaperWM winprop can
  match it. Whether Chrome uses the PiP document's own `document.title` or the
  opener's title needs one more check (§11).
- Ship a **help note** with the three user levers per desktop: GNOME
  Alt+Space → "Always on Top" (bind `toggle-above`) or the extensions above;
  KDE Window Rules "Keep above" on title; tiling WMs `for_window`/`pin` rules;
  or run Chrome under XWayland (`--ozone-platform=x11`), which restores
  `_NET_WM_STATE_ABOVE` at the cost of fractional-scaling sharpness.
- Watch upstream: Chromium crbug 374244479 (Wayland z-order), wayland-protocols
  MR !132 (`xdg-pip`), Mutter issue #1258, Firefox extending `xx-pip-v1` from
  media PiP to Document PiP (`PiPType::DocumentPiP` already exists in the tree).

### 9.4 If a desktop wrapper is ever wanted

Electron, not Tauri: same Chromium engine as the web Player (WASM, WebRTC,
SubtleCrypto identical), `alwaysOnTop` on Windows/macOS/X11, macOS
`type: 'panel'` + `setVisibleOnAllWorkspaces(true, {visibleOnFullScreen: true})`
even floats over other apps' full-screen Spaces (which browser PiP cannot),
and a `window.open`-based pop-out keeps `window.opener`, so the same
rebound-pump design applies. It still cannot pin on Wayland. Open question
whether Electron's `WebContentsView` re-parenting between windows avoids the
reload (unverified).

### 9.5 Mobile shells

- **Android:** a `WidgetBubbleActivity` hosting the WebView, posted as a
  conversation-style bubble notification for the room (Android 11+), gives a
  real interactive floating Widget; on Android 17 the user can also bubble the
  whole shell with no code. Use Activity PiP only for a non-interactive mini
  view (as Element does for calls). Avoid `SYSTEM_ALERT_WINDOW`.
- **iOS:** only display-only PiP of the WebView (Element X's approach) with
  App Store review risk for non-call content; interactive floating does not
  exist. Second-scene floating on iPadOS 26 is interactive but user-arranged.

## 10. Recommendation and roadmap

1. **M-PiP-1 (pure web, small):** "Pop out" on Document PiP as in §9.1, behind
   feature detection; in-page floating panel fallback; help note for Wayland.
   Estimated Player change: parameterise `runWidgetPump` on listen window and
   iframe, a `PopOutHost` component that owns the PiP window lifecycle, a
   placeholder tile. Verify with Playwright (the PiP window shows up as an
   extra `Page`, screenshots work).
2. **M-PiP-2:** auto pop-out for call Widgets via the Media Session handler
   (Chrome); Widget-initiated pop-out via a custom action; compact-layout hint.
3. **Later, only if demanded:** Electron shell for true always-on-top on
   Windows/macOS/X11; Android shell with Bubbles.
4. **Do not pursue:** Tauri for this feature (WebKitGTK has no PiP and weak
   WebRTC), browser extensions, video-PiP mirrors for interactive Widgets, iOS
   interactive floating.

## 11. Open questions

1. Does Chrome title the PiP window with the PiP document's `document.title`
   or the opener's title? (Determines whether the Player can make the window
   rule-matchable.) One Looking-Glass check with a titled PiP document.
2. Why did Chrome 154 open at about 856×622 instead of the requested 400×300
   (bounds cache vs fractional scale)? Matters for the size hint in §9.1.
3. Widget-initiated pop-out: does a click inside the cross-origin Widget iframe
   leave the Player tab with enough transient activation to call
   `requestWindow` after one `postMessage` round-trip? Expected yes per the HTML
   activation model; not tested.
4. `getUserMedia` inside the PiP-hosted Widget was only probed via
   `permissions.query`; an actual camera acquisition and the prompt placement
   (Firefox re-routes WebRTC prompts to the PiP browser) should be exercised
   with Element Call.
5. Firefox on Wayland: will `xx-pip-v1` be extended to Document PiP? Chromium:
   will it ever implement `xdg_toplevel_tag` or `xx-pip`? Both unanswered in
   the trees; watch the bugs listed in §9.3.
6. Android 17 Desktop Interactive PiP: the exact API and the protection level
   of `USE_PINNED_WINDOWING_LAYER` could not be read; determines whether a
   third-party shell can use it.
7. Electron `WebContentsView` re-parenting without reload — untested.
8. Chrome for Android Document PiP timeline beyond desktop-Android form factor —
   press only.

## 12. Key sources

The eight reports carry the complete, per-claim source lists (about 200 URLs
and file citations). The ones that decide the answer:

- WICG Document Picture-in-Picture spec and explainer —
  https://wicg.github.io/document-picture-in-picture/ ,
  https://github.com/WICG/document-picture-in-picture/blob/main/README.md
- WICG #131 "Iframes are reloaded when going into DPIP" —
  https://github.com/WICG/document-picture-in-picture/issues/131 ; #97 (open
  from iframes) — https://github.com/WICG/document-picture-in-picture/issues/97
- Chrome docs — https://developer.chrome.com/docs/web-platform/document-picture-in-picture ;
  chromestatus — https://chromestatus.com/feature/5755179560337408 ;
  auto-PiP — https://developer.chrome.com/blog/automatic-picture-in-picture
- HTML spec iframe insertion/removal —
  https://html.spec.whatwg.org/multipage/iframe-embed-object.html ;
  `moveBefore` — https://github.com/whatwg/dom/pull/1307 ,
  https://developer.mozilla.org/en-US/docs/Web/API/Element/moveBefore
- Firefox: bug 1858562 (implement Document PiP), 2006594 (ship in 151),
  1463402 (video PiP API, 153), 1970372 (`xx-pip-v1`, 141), 1621261 (Wayland
  PiP not on top, NEW), 1536747, 1519893 (`alwaysontop` chrome-only) —
  https://bugzilla.mozilla.org/show_bug.cgi?id=NNN ; MDN Firefox 151/153 notes
- Standards positions: Mozilla #670 —
  https://github.com/mozilla/standards-positions/issues/670 ; WebKit #41 —
  https://github.com/WebKit/standards-positions/issues/41
- Chromium source (HEAD 2026-09-26): `chrome/browser/picture_in_picture/picture_in_picture_window_manager.cc`,
  `chrome/browser/ui/views/frame/browser_widget.cc`,
  `ui/ozone/platform/wayland/host/wayland_toplevel_window.cc`,
  `third_party/blink/renderer/core/dom/node.cc`,
  `third_party/blink/renderer/core/html/html_frame_element_base.cc`,
  `chrome/browser/picture_in_picture/auto_picture_in_picture_tab_helper.cc`
- Firefox source: `dom/documentpip/DocumentPictureInPicture.cpp`,
  `toolkit/components/windowwatcher/nsWindowWatcher.cpp`,
  `widget/gtk/nsWindowWayland.cpp`, `widget/cocoa/nsCocoaWindow.mm`
- WebKit source: `Source/WebCore/Modules/pictureinpicture/`,
  `Source/WebCore/platform/mac/VideoPresentationInterfaceMac.mm`,
  `Source/WebCore/dom/ContainerNode.cpp`; WebKit bug 202756 (GTK PiP, NEW)
- Wayland: `xdg-toplevel-tag-v1` — https://wayland.app/protocols/xdg-toplevel-tag-v1 ;
  `xdg-pip` MR — https://gitlab.freedesktop.org/wayland/wayland-protocols/-/merge_requests/132 ;
  Mutter #1258 — https://gitlab.gnome.org/GNOME/mutter/-/issues/1258 ;
  KWin `xx-pip-v1` — https://invent.kde.org/plasma/kwin/-/merge_requests/3612
- Wrappers: Electron Wayland note (PR #50560) —
  https://github.com/electron/electron/issues/50403 ; Electron Document PiP —
  https://github.com/electron/electron/issues/39633 ; Tauri —
  https://github.com/tauri-apps/tao/issues/1134
- Android: PiP — https://developer.android.com/develop/ui/views/picture-in-picture ;
  Bubbles — https://developer.android.com/develop/ui/views/notifications/bubbles ;
  Android 17 — https://developer.android.com/blog/posts/android-17-is-here
- Apple: video-call PiP —
  https://developer.apple.com/documentation/avkit/adopting-picture-in-picture-for-video-calls ;
  WebKit bug 303885 (PiP in Home Screen web apps)
- Prior art: Jitsi Document PiP (2026-09-02) —
  https://jitsi.org/blog/introducing-document-pip-for-browser-meetings/ ;
  Spotify — https://developer.chrome.com/blog/spotify-picture-in-picture ;
  Pop-Upz — https://github.com/AMV0027/Pop-Upz
- Element: `PersistedElement.tsx`, `AppTile.tsx` (pop-out), `StopGapWidget.ts`
  (`set_always_on_screen`), Element X `CallScreen.swift` /
  `ElementCallActivity.kt` (local checkouts under `~/projects/element/`)
