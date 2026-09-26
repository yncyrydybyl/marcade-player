# 04 — Alternative stacks & prior art for an always-on-top, interactive Matrix mini app

Research date: 2026-09-26. Scope: everything *beyond* the raw browser APIs (desktop wrappers,
browser extensions, browser-vendor features, Matrix-ecosystem prior art, other mini-app ecosystems).
Claims are verified against primary sources unless marked **[unverified]**. Local repo paths are absolute.

---

## (a) Executive summary and ranked recommendation

**Bottom line.** Nothing outside the browser gives a *web page* an always-on-top window; every
route that works is either (1) the browser's own Document Picture-in-Picture (DPiP) window, or
(2) a native shell that owns a top-level OS window and sets its z-order. Both have hard,
platform-shaped edges:

* **DPiP** (Chrome/Edge 116+, Firefox 151+ since 2026-05; no Safari; no Android/WebView per
  chromestatus) is the only pure-web answer. It explicitly allows cross-origin `<iframe>`s inside
  the PiP document (WICG spec), so the widget iframe can live there. Limits: exactly one PiP window
  per browser, closes when the opener tab navigates/closes, no programmatic position, needs a
  user gesture. A shipping open-source Chrome extension ("Pop-Upz") does precisely
  "DPiP window + full-size iframe of an arbitrary URL" and is a ready-made recipe.
* **Native shells:** always-on-top works on Windows, macOS and X11 in every framework surveyed
  (Tauri, Electron, Wails, Neutralino, Flutter, MAUI, Qt). **On Linux/Wayland it is a silent no-op
  everywhere** (xdg-shell has no z-order control): Tauri/tao closed their issue as "upstream" and
  merely documented it (tao PR #1135, 2025-08-25); Electron documented "Not supported on Wayland"
  (PR #50560, 2026-06-08); Wails uses the same `gtk_window_set_keep_above`; Qt's
  `WindowStaysOnTopHint` is ignored on Plasma Wayland. Escape hatches are `GDK_BACKEND=x11`
  (XWayland) or the wlr-layer-shell protocol (KDE/wlroots only, not GNOME) — see the OS-layer
  report for details.
* **Browser extensions cannot do it:** `chrome.windows.create` has no `alwaysOnTop` (the Window
  property is read-only; feature requests crbug 933215/822425; W3C WebExtensions CG issue #443
  open since 2023-08 with Safari opposed); Chrome's old Panels were removed in Chrome 54 (2016);
  `chrome.app.window.alwaysOnTop` belonged to Chrome Apps, which are being shut down
  (July 2025 → Oct 2028). Firefox's `alwaysRaised`/`alwaysontop` `window.open` features are
  chrome-privileged only.
* **Matrix ecosystem has no pop-out prior art.** Element Web's "PiP" is strictly in-page
  (`PersistedElement` keeps the widget iframe mounted in a body-level container and re-positions
  it with CSS transforms; `m.always_on_screen` only asks the client to *keep the tile on screen
  while the user views another room*). Element Web's "Pop out" button just opens the widget URL
  in a new tab with `noopener` — the driver is not carried over. Element Desktop (Electron) sets
  no `alwaysOnTop` anywhere and denies `window.open`. No MSC mentions pop-out/PiP/detached widgets.
  Element X mobile uses *native* PiP of the call WebView (Android `enterPictureInPictureMode`,
  iOS `AVPictureInPictureController`) — non-interactive by OS design.
* **Other mini-app ecosystems:** Google Meet and (Oct 2026) Teams-web use DPiP; Slack/Teams/Discord
  desktop pop-outs are ordinary always-on-top Electron/native windows; Telegram Mini Apps have
  only a "minimize to bar" (a floating PiP is an open tdesktop request); WeChat's 浮窗 is a
  user-side, in-app feature. Discord Activities expose `setConfig({use_interactive_pip})`, i.e.
  an *in-client* interactive PiP of the iframe — the closest analogue to Element's in-page PiP.

### Ranked recommendation (per platform)

| Rank | Stack | Where it wins | Verdict |
|---|---|---|---|
| 1 | **Pure web: Document PiP hosting the widget `<iframe>`** | Chrome/Edge/Firefox desktop (Win/macOS/Linux incl. Wayland — the browser owns the window) | Ship first. Only route with zero install; interactive; works on Wayland because Chromium/Firefox implement the PiP window themselves. Needs a driver relay whose `message` listener is bound to the PiP `Window` (see §4.6). Widget reloads once on pop-out (unavoidable in web). |
| 2 | **Electron wrapper** | Windows, macOS (incl. `type:'panel'` over fullscreen apps), Linux/X11 | Best desktop wrapper for *this* workload: Chromium engine = same WASM/WebRTC/crypto behaviour as the web app; `window.open` + `setWindowOpenHandler({alwaysOnTop:true})` keeps `window.opener` so the postMessage relay is trivial; `executeJavaScript(code, true)` bypasses user-gesture rules. DPiP itself is **not** available inside Electron (issue #39633 still open). Wayland: no. |
| 3 | **Tauri v2 wrapper** | Windows (WebView2), macOS (WKWebView), Linux/X11 | Small binary, but Linux uses WebKitGTK (WebRTC off by default, GStreamer/pipewire plumbing, stability complaints) and windows are separate webviews with **no `window.opener`** — relay must go through Tauri events or a second client instance. Wayland: no. Choose only if binary size/Rust integration matters more than Linux media fidelity. |
| 4 | **Native mobile shells** (Android Activity PiP / iOS AVPiP of a WebView) | Android, iOS | Proven by Element X, but OS PiP windows are **not interactive** (Android: remote actions only; iOS: play/pause-style controls). "Fully interactive floating" on Android means an overlay window (`SYSTEM_ALERT_WINDOW`) — see mobile report. |
| 5 | Wails / Neutralino / Flutter+webview / .NET MAUI / Qt WebEngine / CEF | same as Tauri/Electron | No capability Tauri or Electron lacks; identical Wayland limitation; weaker ecosystems for a Matrix WASM client. Not recommended. |
| — | Browser extension | — | Cannot create always-on-top windows. An extension can only do what the page can (DPiP), plus strip `X-Frame-Options`/CSP via `declarativeNetRequest`. Not worth a store listing. |
| — | PWA / Isolated Web App | — | No always-on-top API (Additional Windowing Controls offers minimize/maximize/restore/setResizable only). DPiP still applies to PWAs. |

---

## (b) Comparison table

| Stack | Platforms | Always-on-top mechanism | Linux/Wayland caveat | Widget-iframe / Matrix-client compatibility | Driver relay to popped-out widget | Effort |
|---|---|---|---|---|---|---|
| Pure web — Document PiP | Chrome/Edge ≥116, Firefox ≥151 (desktop only); no Safari, no Android | Browser-owned PiP window (`documentPictureInPicture.requestWindow`) | None (browser implements it; works on Wayland) | Cross-origin iframes explicitly allowed in PiP doc; same engine as main tab | PiP document is same-origin with opener: host script runs in opener, reaches `pipWindow.document`'s iframe; listen for `message` on `pipWindow` | Low–Med |
| Pure web — `window.open` popup | all | none (browsers ignore `alwaysRaised`/`alwaysOnTop`) | — | fine | `window.opener` postMessage | n/a (not on top) |
| Browser extension (MV3) | Chrome/Edge/Firefox | none for windows; can call DPiP from a content script | — | can strip XFO/CSP headers | as DPiP | Low but no gain |
| PWA / IWA | Chromium | none (AWC has no z-order) | — | fine | as DPiP | — |
| Electron | Win, macOS, Linux | `BrowserWindow({alwaysOnTop})`, `setAlwaysOnTop(true,'floating'|'screen-saver'…)`, macOS `type:'panel'` (NSPanel, non-activating, over fullscreen), `setVisibleOnAllWorkspaces` (macOS/Linux) | Documented "Not supported on Wayland (Linux)" (PR #50560, 2026-06) | Chromium: WASM/WebRTC/SubtleCrypto identical to Chrome | `window.open` + `setWindowOpenHandler` → opener kept; or main-process IPC; `executeJavaScript(code,true)` grants gesture; WebContentsView re-parenting could avoid reload [unverified] | Med |
| Tauri v2 (wry/tao) | Win, macOS, Linux, iOS, Android | `WebviewWindow` `alwaysOnTop`/`setAlwaysOnTop`, `setVisibleOnAllWorkspaces` (not Win/iOS/Android), `decorations:false` | GTK `gtk_window_set_keep_above` no-op on Wayland; tao #1134/tauri #3117 closed as upstream; `GDK_BACKEND=x11` workaround; layer-shell only KDE/wlroots | Linux = WebKitGTK: media-stream disabled by default, needs GStreamer/pipewire plugins; stability complaints; Windows = WebView2 (Chromium); macOS = WKWebView | Separate webviews, no `window.opener`; use `emitTo` events or Rust-side bridge; BroadcastChannel only with shared WebContext (Linux) | Med–High (Linux) |
| Wails v3 | Win, macOS, Linux | `SetAlwaysOnTop`; Linux `gtk_window_set_keep_above` | same as Tauri | Linux WebKitGTK | Go-side events | Med |
| Neutralino | Win, macOS, Linux | `Neutralino.window.setAlwaysOnTop` | same (GTK/WebKitGTK) [unverified impl] | WebKitGTK on Linux | Neutralino events | Med |
| Flutter desktop + webview | Win, macOS, Linux | `window_manager.setAlwaysOnTop` | Issue #538: no effect on KDE Wayland | desktop webview not first-party (flutter #99597) | platform channels | High |
| .NET MAUI | Win, macOS(Catalyst) | WinUI `OverlappedPresenter.IsAlwaysOnTop` | no Linux target at all | WebView2 / WKWebView | .NET interop | High |
| Qt WebEngine | Win, macOS, Linux | `Qt::WindowStaysOnTopHint` | ignored on Plasma Wayland (Qt forum 143381; KDE discuss 3106) | Chromium-based (QtWebEngine) | QWebChannel | High |
| CEF | Win, macOS, Linux | host window flags (e.g. `WS_EX_TOPMOST`) [unverified detail] | same Wayland limit | Chromium | native IPC | High |
| Android shell | Android | Activity PiP (`enterPictureInPictureMode`) — non-interactive; overlay window for interactive | — | WebView (Chromium) | JS bridge | Med |
| iOS shell | iOS | `AVPictureInPictureController` over a WKWebView source view — non-interactive | — | WKWebView | JS bridge | Med |

---

## (c) Detailed findings

### 1. Desktop wrappers

#### 1.1 Tauri v2
* API surface: `WebviewWindow` options `alwaysOnTop`, `alwaysOnBottom`, `decorations`,
  `visibleOnAllWorkspaces`; methods `setAlwaysOnTop`, `setVisibleOnAllWorkspaces`, `setFocusable`,
  `setIgnoreCursorEvents` (JS API reference: https://v2.tauri.app/reference/javascript/api/namespacewindow/).
  `visibleOnAllWorkspaces` was added in 2.0.0-beta.0 (commit a2fc3a6); tao docs say
  `with_visible_on_all_workspaces`: "iOS / Android / Windows: Unsupported"
  (https://docs.rs/tao/latest/tao/window/struct.WindowBuilder.html).
* **Wayland:** tauri-apps/tauri #3117 "[bug] Always on top not working on Wayland" (opened
  2021-12-26, label `status: upstream`, closed) — https://github.com/tauri-apps/tauri/issues/3117 ;
  tauri-apps/tao #1134 "Wayland + with_always_on_top not working" (GNOME 48, 2025) closed by
  **docs-only** PR #1135 "docs: always on top/bottom on wayland" merged 2025-08-25 —
  https://github.com/tauri-apps/tao/issues/1134 . Root cause stated across these threads: the
  GTK3 backend calls `gtk_window_set_keep_above`/`gtk_window_move`, which GDK's Wayland backend
  ignores because xdg-shell has no keep-above/absolute-position; also tauri #14913 "Window
  position & order management does not work on Linux (wayland backend)". Workaround:
  `GDK_BACKEND=x11` / `WAYLAND_DISPLAY=""` (XWayland). A third-party Tauri app documents the
  same ("原生 Wayland 下 always_on_top 与 set_position 被静默丢弃", dsh-tauri #649, PR #702 adds a
  "force XWayland" switch). Layer-shell: `gtk-layer-shell` gives a real OVERLAY layer but only on
  wlroots/KDE, not GNOME, and Tauri's AppImage GTK hook can override `GDK_BACKEND` and silently
  disable it (tauri #15781).
* **Engine differences that matter for a Matrix widget host:** Linux = WebKitGTK. Discussion
  "Functional WebRTC in WebkitGTK on Linux!" (tauri-apps #8426) and issue #13143 ("The current
  browser does not support WebRTC" on Ubuntu 22.04) show WebKitGTK ships with media streams
  disabled, has no permission prompt, and needs GStreamer core/base/good/pipewire plugins;
  discussion #8524 ("Webkit is totally unstable, so we need to use chromium or firefox instead")
  records broader WASM/stability complaints. Windows = WebView2 (Chromium), macOS = WKWebView
  (SharedArrayBuffer/Atomics.waitAsync arrived in WebKit 16.3-era builds — discussion #6269).
  Net: a matrix-rust-sdk WASM + WebRTC widget host is safest on WebView2, acceptable on
  WKWebView, riskiest on WebKitGTK. Webview version matrix:
  https://v2.tauri.app/reference/webview-versions/ .
* **Multi-window & iframes:** each `WebviewWindow` is its own webview/JS realm. `window.open`
  is intercepted by wry's `with_new_window_req_handler` (allow/deny; tauri #10151) — there is no
  `window.opener` relationship between Tauri windows. Cross-window messaging is via Tauri events
  (`emitTo(label, …)`, capability file must allow the target window;
  https://v2.tauri.app/reference/javascript/api/namespaceevent/). `BroadcastChannel`/`localStorage`
  sharing between windows is unreliable on Linux unless webviews share a `WebContext`
  (wry #1308; tauri #10981, #14369). Consequence for Marcade: a popped-out widget window would
  either host a *second* WASM client (heavy, duplicate sync/crypto) or need a Rust-side relay that
  forwards raw widget-API JSON between the main window's driver and the pop-out webview's iframe.
  A cross-origin iframe inside a Tauri window works like in any WebKit/WebView2 page (no Tauri IPC
  inside the iframe unless `dangerousRemoteDomainIpcAccess`).

#### 1.2 Electron
* API: `new BrowserWindow({ alwaysOnTop: true, type: 'panel' | 'toolbar' | … })`,
  `win.setAlwaysOnTop(flag, level, relativeLevel)` with levels `normal, floating, torn-off-menu,
  modal-panel, main-menu, status, pop-up-menu, screen-saver` ("from `floating` to `status`
  the window is placed below the Dock/taskbar; from `pop-up-menu` up it is above"),
  `setVisibleOnAllWorkspaces(visible, {visibleOnFullScreen, skipTransformProcessType})`
  ("does nothing on Windows") — https://www.electronjs.org/docs/latest/api/browser-window .
  macOS `type: 'panel'` = NSPanel non-activating, joins all Spaces, floats over fullscreen apps
  (PR #34388; PR #40307 in Electron 28 fixed focus activation).
* **Wayland:** issue #50403 "setAlwaysOnTop has no effect under Wayland" (Electron 41.0.3,
  reported 2026-03-20; `isAlwaysOnTop()` lies) closed by **docs-only** PR #50560 (merged
  2026-06-08): "Not supported on Wayland (Linux)" added to `setAlwaysOnTop`, `isAlwaysOnTop`
  and the `alwaysOnTop` constructor option — https://github.com/electron/electron/issues/50403 .
  Older: #36364 (alwaysOnTop+visibleOnAllWorkspaces only after manual focus), #37865 (not over
  fullscreen apps), #28052.
* **Document PiP inside Electron: not available.** electron/electron #39633 "[Enhancement]:
  support new documentPictureInPicture M116 Feature" is still open (latest "+1" comments
  2026-06 … 2026-08) — https://github.com/electron/electron/issues/39633 . So in Electron the
  always-on-top *must* be a BrowserWindow.
* **Relay:** `webContents.setWindowOpenHandler(() => ({ action: 'allow',
  overrideBrowserWindowOptions: { alwaysOnTop: true, … } }))` keeps the normal Chromium
  `window.opener`/`postMessage` link (https://www.electronjs.org/docs/latest/api/window-open ).
  `webContents.executeJavaScript(code, true)` removes user-gesture requirements (used by Jitsi's
  SDK, see §4.5). Electron ≥30 `WebContentsView` can be removed/added with
  `contentView.removeChildView/addChildView`; re-parenting a view into another `BaseWindow`
  without reload is plausible but **[unverified]** in the docs
  (https://www.electronjs.org/docs/latest/api/web-contents-view ).
* **Element Desktop (Electron):** `src/electron-main.ts` on `develop` contains no `alwaysOnTop`
  (only the single `global.mainWindow = new BrowserWindow(…)`); `src/webcontents-handler.ts`
  line ~277 `setWindowOpenHandler` returns `{ action: "deny" }` and links go to
  `shell.openExternal`. Issue element-desktop #2479 "Open chats in their own window" was closed
  (2025-08). `gh search issues` for "always on top"/"picture in picture" in element-desktop: no
  relevant hits. => Element Desktop has **no** always-on-top/PiP window for calls or widgets.

#### 1.3 Wails, Neutralino, Pake, Flutter, MAUI, Qt, CEF
* **Wails v3:** `WebviewWindow.SetAlwaysOnTop(bool)`; macOS levels (`MacWindowLevelFloating`);
  Linux implemented as `C.gtk_window_set_keep_above(…)` in
  `v3/pkg/application/linux_cgo_gtk3.go` (and v2 `window.go`) → same Wayland no-op. Known bugs:
  #3834 (v3 macOS AOT not sticking), #4272 (Windows `HWND_TOPMOST` over fullscreen).
  https://v3.wails.io/reference/window/
* **Neutralino:** `Neutralino.window.setAlwaysOnTop(bool)` (https://neutralino.js.org/docs/api/window/);
  Linux backend is webkit2gtk → same caveat **[implementation unverified]**.
* **Pake:** Tauri-based wrapper; exposes `always_on_top` config **[unverified — no primary hit]**;
  inherits all Tauri caveats.
* **Flutter desktop:** `window_manager.setAlwaysOnTop`; leanflutter/window_manager #538
  "[Linux/Wayland] setAlwaysOnTop not working" (KDE Plasma); first-party desktop WebView still an
  open request (flutter #99597).
* **.NET MAUI:** Windows via `OverlappedPresenter.IsAlwaysOnTop`
  (https://learn.microsoft.com/en-us/windows/windows-app-sdk/api/winrt/microsoft.ui.windowing.overlappedpresenter.isalwaysontop);
  no Linux target; discussion dotnet/maui #9107.
* **Qt WebEngine:** `Qt::WindowStaysOnTopHint` on a `QWebEngineView` top-level; on Plasma
  Wayland the hint is ignored (Qt forum "How to get window stays on top in plasma wayland??"
  https://forum.qt.io/topic/143381 ; KDE Discuss #3106). QtWebEngine = Chromium, so engine
  compatibility is good.
* **CEF:** the host application owns the native top-level window and sets its own
  topmost flags; Chromium engine. No CEF-specific always-on-top API **[unverified]**.

#### 1.4 PWA / Isolated Web Apps
* No always-on-top for installed PWAs. Chromium's Additional Windowing Controls explainer offers
  `minimize()/maximize()/restore()/setResizable()` and `display-state` media features, gated on
  the `window-management` permission — no z-order control
  (https://github.com/w3c/window-management/blob/main/EXPLAINER_additional_windowing_controls.md).
  IWAs get stricter isolation and more APIs but no always-on-top API was found
  (https://developer.chrome.com/docs/iwa/introduction ; https://www.chromium.org/blink/launching-features/isolated-web-apps/).
* `chrome.app.window.create({alwaysOnTop})` existed only for Chrome Apps
  (https://developer.chrome.com/docs/apps/reference/app/window); Chrome Apps end-of-support is
  staged July 2025 (ChromeOS 138, last user-installed) → Oct 2028 (all managed)
  (https://support.google.com/chrome/a/answer/15950395).
* DPiP from an installed PWA works but the PiP window's saved size/position can jump
  (WICG/document-picture-in-picture #134).

### 2. Browser extensions
* `chrome.windows.create()` has no `alwaysOnTop` parameter; `Window.alwaysOnTop` is a read-only
  state property. Feature requests: crbug.com/933215 and crbug.com/822425 (referenced on
  chromium-extensions group thread "chrome.windows alwaysOnTop?"); rationale given there is
  phishing/keystroke-stealing. W3C WebExtensions CG issue #443 "Always on Top window"
  (opened 2023-08-22 by hanguokai; label `opposed: safari`; "Needs further discussion"; author
  notes DPiP is limited to one window and unusable from popup/offscreen documents) —
  https://github.com/w3c/webextensions/issues/443 .
* Chromium Panels (`chrome.windows.create({type:'panel'})`, always-on-top docked windows) were
  removed in Chrome 54 (Oct 2016) on all platforms except ChromeOS; `'panel'` is now
  "deprecated, available only to existing allowlisted extensions on ChromeOS"
  (https://www.ghacks.net/2016/10/19/google-removes-panel-support-from-chrome/ ; chrome.windows docs).
* Firefox: bug 1519893 added an `alwaysontop` `window.open` feature (Firefox 66,
  `WS_EX_TOPMOST`) **chrome-privileged only**, as infrastructure for Firefox's own video PiP
  (blocks bug 1520329); `alwaysRaised` is chrome-only since Firefox 44 (bug 274088). The
  `dom.disable_window_open_feature.*` prefs are obsolete: web content can only request "popup vs
  tab" (MDN Window.open; https://arai-a.github.io/window-open-features/firefox.html).
* **Extensions that pop arbitrary pages into DPiP — mechanism (Pop-Upz, AMV0027/Pop-Upz):**
  `background.js` handles `chrome.action.onClicked`/`contextMenus.onClicked` and injects
  `content.js` with `chrome.scripting.executeScript`; `content.js` checks
  `'documentPictureInPicture' in window` and calls `window.documentPictureInPicture.requestWindow({…})`
  **synchronously inside the click handler** (transient activation), then writes
  `<iframe id="pip-iframe" src="${currentUrl}">` into the PiP document; `rules.json`
  (`declarativeNetRequest`) removes `X-Frame-Options`, `Frame-Options` and
  `Content-Security-Policy` response headers for `sub_frame` so any site can be framed.
  (https://dev.to/arunmozhi_varman_k/how-i-built-pop-upz-an-always-on-top-floating-web-player-using-chromes-document-pip-api-5544 ;
  repo https://github.com/AMV0027/Pop-Upz). Other store items ("Picture in Picture - PiP View",
  "Force Picture-in-Picture", Google's own PiP extension) are video-element PiP, not documents.
  Takeaway: an extension adds nothing Marcade cannot do itself except header stripping — and
  Matrix widgets are already designed to be framed.

### 3. Browser-specific features
* **Chrome/Edge:** DPiP shipped in 116 (desktop). chromestatus API (feature 5755179560337408,
  fetched 2026-09-26): Chrome desktop 116, `android: null`, `webview: null`; Firefox position
  Positive; Safari "No signal — some concerns". Options `disallowReturnToOpener` (124),
  `preferInitialWindowPlacement` (130); `resizeBy/resizeTo` with gesture (121). Only one PiP
  window; cannot navigate; position not settable; closes with opener
  (https://developer.chrome.com/docs/web-platform/document-picture-in-picture). Chrome for Android
  has been "preparing" DPiP (May 2025 reports) but nothing shipped per chromestatus.
* **Firefox:** DPiP shipped in **Firefox 151** (2026-05-19 per developer-signals; Phoronix
  "Firefox 151 Now Available With Document Picture-in-Picture API"); pref
  `dom.documentpip.enabled`; bug 2006594 "Enable Document Picture-in-Picture on Desktop in
  release"; standards position mozilla/standards-positions #670; Android: no. Firefox's window
  includes a "Return" button; closes on opener navigation/reload.
* **Vivaldi:** "Floating panels" are in-window overlays, not OS windows
  (https://vivaldi.com/blog/floating-panels/); forum thread "Always on top window" (#7757):
  not implemented, users point at third-party tools; Chromium prevents external topmost.
  Web Panels = in-window sidebars.
* **Arc "Little Arc":** a separate lightweight window for external links, not always-on-top
  (https://resources.arc.net/hc/en-us/articles/19235387524503). **Zen "Compact mode":** sidebar
  auto-hide; users request a Little-Arc equivalent (zen-browser/desktop discussion #4633).
  **Edge "mini player" / Opera "video pop-out":** video-only players **[Edge feature unverified]**.
  No 2025/2026 vendor announcement of an always-on-top *page* window other than DPiP.

### 4. Matrix ecosystem prior art

#### 4.1 Element Web in-page PiP — `PersistedElement` mechanism
Local (older) copy: `/var/home/t/projects/element/element-web/node_modules/matrix-react-sdk/src/components/views/elements/PersistedElement.tsx`
(matrix-react-sdk 3.81.1; the element-web checkout at `/var/home/t/projects/element/element-web`
is at c6e1a3d59, 2023-10-02, i.e. pre-monorepo, so the app code is under `node_modules/matrix-react-sdk`).
Current upstream: `apps/web/src/components/views/elements/PersistedElement.tsx`,
`apps/web/src/vector/index.html` (`<div id="mx_PersistedElement_container">`),
`apps/web/src/components/structures/PipContainer.tsx`, `apps/web/src/viewmodels/room/WidgetPipViewModel.tsx`,
`apps/web/src/components/views/elements/PersistentApp.tsx` (verified via `gh search code`).

Mechanism (from the local source):
* `PersistedElement.render()` returns only an empty placeholder `<div ref={collectChildContainer}/>`
  in the normal React tree.
* The real children (the `AppTile` body with the widget `<iframe>`) are rendered with
  `ReactDOM.render(...)` into a **separate root**: `getOrCreateContainer("mx_persistedElement_" + persistKey)`,
  a `<div>` appended to `document.body` (`getPersistKey(appId) = "widget_" + appId`).
* `updateChildPosition()` copies the placeholder's `getBoundingClientRect()` onto the persisted
  node as `position:absolute; top:0; left:0; transform: translateX(..) translateY(..); width; height; zIndex (default 9)`.
  A `ResizeObserver` on the placeholder, `window resize`, and the `timeline_resize` dispatcher
  action trigger repositioning; `PipContainer` also exposes `movePersistedElement` so the
  draggable PiP tile can re-sync on drag.
* Unmount only hides (`display:none`); `destroyElement(persistKey)` removes the container on
  logout/widget removal. Hence the iframe node never moves in the DOM and never reloads —
  the well-known "moving an iframe re-parents → reload" problem is avoided entirely.

#### 4.2 `m.always_on_screen` semantics
* matrix-widget-api 1.17.0 (local: `/var/home/t/projects/marcade/marcade-player/node_modules/matrix-widget-api/src/`):
  `interfaces/Capabilities.ts:22` `AlwaysOnScreen = "m.always_on_screen"`;
  `VideoConferenceCapabilities = [AlwaysOnScreen]`; widget side `WidgetApi.setAlwaysOnScreen(value)`
  sends `fromWidget` action `set_always_on_screen` (`interfaces/StickyAction.ts`,
  `WidgetApiAction.ts:39`) and resolves `res.success`.
* Client side (matrix-react-sdk `src/stores/widgets/StopGapWidget.ts` ~line 340): on
  `action:set_always_on_screen`, if the widget holds the capability, calls
  `ActiveWidgetStore.setWidgetPersistence(widgetId, roomId, value)` and acks. `PipContainer`
  then shows `WidgetPip` when the persistent widget is not docked or the user views another
  room. `StopGapWidgetDriver.ts` lines 112/126 auto-grant it to Jitsi/Element Call widgets.
  User-facing text (`i18n/strings/en_EN.json:1074`): "Remain on your screen when viewing another
  room, when running" / "Remain on your screen while running". Also used by Element's Jitsi
  wrapper `src/vector/jitsi/index.ts:342-506` (set true on join, false before hangup).
* Spec status: `always_on_screen` appears in **no** file of the local
  `/var/home/t/projects/matrix-spec-proposals` checkout (grep, 2026-08-25 HEAD), not in MSC2762
  (PR #2762, still open; capabilities model only), and only in MSC1236's Google Doc (not
  fetchable). `gh search issues` in matrix-spec-proposals for always_on_screen / PiP / pop-out
  returned nothing; MSC3803 "Matrix Widget API v2" (open, needs-implementation) has no such text.
  **No MSC describes detached/pop-out/PiP widgets.** Semantically the capability is
  "keep my tile mounted and visible inside the client" — nothing about OS-level windows.

#### 4.3 Element Web "Pop out" button
`AppTile.tsx:553-566` (`onPopoutWidgetClick`): reloads Jitsi to avoid double-join, then
`Object.assign(document.createElement("a"), { target:"_blank", href: sgWidget.popoutUrl, rel:"noreferrer noopener" }).click()`.
The widget is opened **alone**, with `noopener` — no driver, no widget API. Widgets can set
`io.element.requires_client` to hide the button (`ElementWidgetCapabilities.ts:26`,
`AppTile.determineInitialRequiresClientState`). Element Web has no DPiP usage
(`gh search code documentPictureInPicture` in element-hq/element-web: 0 hits).

#### 4.4 Element Call
`/var/home/t/projects/element-call/src/state/PipLayout.ts` (HEAD bcc9bcc1, 2026-06-03) is a
pure *layout* function — builds a spotlight-only tile set for the in-page PiP tile
(`registerSpotlight(media.spotlight, platform === "desktop" ? false : true)` — no maximise on
desktop "since we want the rounded corners and the footer"). No `documentPictureInPicture`
anywhere in EC (local grep + GitHub code search); `disablePictureInPicture` is set on `<video>`s.
Issues: element-call #1229 "Ability to pop out video tiles (picture-in-picture)" open since
2023-07-10 (`X-Needs-Design`, `X-Needs-Product`; notes Firefox lacking API and LiveKit
off-screen unsubscribe); #120 "Picture in Picture" (2021) closed 2026-08-27 [closure reason not
visible]; element-web #24601 "Element Call video room PIP (always on top) avatars…" refers to
the in-page tile.

#### 4.5 Element X / mobile, Element Desktop, Jitsi
* Element X Android: `features/call/impl/.../ElementCallActivity.kt` calls
  `enterPictureInPictureMode(getPictureInPictureParams())` (native Activity PiP of the WebView);
  element-call-android `ElementCallPictureInPicture.kt`; issue #13 (PiP stays open after call).
  Element X iOS: `CallScreen.swift` creates `AVPictureInPictureController(contentSource:
  .init(activeVideoCallSourceView: webViewWrapper, …))`. Both are OS PiP → not interactive
  beyond OS-provided actions.
* Element Desktop: no always-on-top (see §1.2).
* Jitsi `jitsi-meet-electron-sdk` (current tree: `pip/`, `remotecontrol/`, `popupsconfig/`…):
  `pip/main.js` finds the Jitsi iframe and runs `requestPictureInPicture` via
  `jitsiFrame.executeJavaScript(pipScript, true)` — "executes … with userGesture: true to
  bypass transient activation". That is *video* PiP; the older separate always-on-top
  BrowserWindow feature is no longer in the tree **[history unverified]**.
* Other clients: Nordeck NeoBoard/BarCamp — no pop-out issues found; Cinny, FluffyChat,
  Commet, SchildiChat — no PiP/always-on-top code or issues found via GitHub search; Nheko uses
  `Qt.WindowStaysOnTopHint` only for modal dialogs; Fractal — not searchable via gh (GitLab).

#### 4.6 Design implication for Marcade: relaying the widget transport across windows
* `PostmessageTransport(sendDirection, widgetId, transportWindow, inboundWindow)`
  (`src/transport/PostmessageTransport.ts:42-66`) is already parameterised on both windows;
  `ClientWidgetApi` hard-wires `iframe.contentWindow` as target and the host `window` as inbound
  (`ClientWidgetApi.ts:163-187`). Widget side (`WidgetApi.ts:145-150`) talks to `window.parent`.
* Marcade's own driver (`/var/home/t/projects/marcade/marcade-player/src/widget/driver.ts:150-216`)
  listens on `window` for `message`, filters `event.source !== iframe.contentWindow`, and posts
  replies to `iframe.contentWindow`. For a **DPiP pop-out** the widget iframe lives in the PiP
  document; the widget posts to `window.parent` = the PiP `Window`, so the driver must
  `pipWindow.addEventListener("message", …)` and keep `pipIframe.contentWindow` as target —
  a one-line parameterisation (`listenWindow` + `targetWindow`). Same-origin PiP document means
  no extra relay hop is needed (the WICG spec explicitly allows cross-origin iframes inside the
  PiP window). Because the iframe is re-created, the widget reloads once; keep the widget id and
  the cached capability approval so the handshake is silent.
* For an **Electron/`window.open`** pop-out (same-origin host page in the new window) the
  same pattern works via the `window.open` return value; if the pop-out page is a separate app
  instance, relay with `window.opener.postMessage` (widget → pop-out parent → opener host) or a
  `BroadcastChannel` (same origin, Chromium fine; WebKitGTK only with shared context).
* For **Tauri** there is no opener: relay through Tauri events (`emitTo`) with a thin Rust
  forwarder, or run a second client — the former is the only sane option.
* A `SharedWorker`-hosted single client is theoretically the cleanest multi-window design but
  unproven with matrix-rust-sdk WASM (IndexedDB/crypto in workers) **[unverified]**.

### 5. Other mini-app ecosystems
| Ecosystem | Pop-out/PiP behaviour | Technology |
|---|---|---|
| Google Meet (web) | Interactive PiP with hand-raise, captions, layout, chat; auto-PiP on tab switch (Aug 2024) | Chrome Document PiP (developer.chrome.com blog "document-pip-use-case"; Workspace Updates 2024-08) |
| Microsoft Teams | Desktop: pop-out meeting/app windows with "Pin window to the top" (Ctrl+Shift+T, Dec 2025); Web: "Picture-in-Picture Call Monitor" scheduled Oct 2026 | Desktop: native/WebView2 windows; Web: Document PiP [inferred] (m365admin.handsontek.net) |
| Slack Huddles | Desktop: huddle opens in its own window / "mini window"; clips get an in-app floating mini-player | Electron BrowserWindow [inferred]; web version PiP not verified |
| Discord | Activities: `discordSdk.commands.setConfig({ use_interactive_pip: true })` → interactive in-client PiP of the Activity iframe; desktop PiP resizable (2024); stream "Pop Out" window with "Stay On Top" | In-client (Electron) windows; not browser PiP |
| Telegram Mini Apps | "Mini App bar" minimize-to-bottom (2024) with SDK events for minimized/restored; floating PiP for mini apps requested (tdesktop #28335, open since 2024-08-31) | In-app UI |
| WeChat mini programs | User-side 浮窗 (up to 5 floating entries) — an in-app bubble/shortcut, not a live window; no developer API found **[unverified]** | In-app UI |
| Zoom | "Keep on Top" toggle for meeting window | Native windows |
| Figma / Notion | No floating/always-on-top pop-outs found **[unverified]** | — |

---

## (d) Open questions
1. Does Chromium allow `documentPictureInPicture.requestWindow()` when the *gesture* originates
   inside the cross-origin widget iframe (WICG issue #97 "Allow opening PiP windows from iframes")?
   Marcade's host UI can supply the click, but a widget-initiated "pop me out" needs checking.
2. Electron `WebContentsView` re-parenting between `BaseWindow`s without reload — verify
   empirically; if it works, Electron could pop out a widget with zero reload (widget hosted in a
   view, `window.parent` shimmed via preload).
3. Tauri: does `dangerousRemoteDomainIpcAccess`-free iframe messaging plus a Rust event relay
   keep latency acceptable for call widgets (Element Call inside a pop-out)?
4. Firefox 151 DPiP on Linux/Wayland: confirmed shipped for desktop generally; Wayland-specific
   behaviour (popup stacking under GNOME) untested.
5. Why element-call #120 was closed in 2026-08 (implemented in-page only, or won't-fix?).
6. Whether Slack/Teams *web* clients use DPiP today (Teams web PiP is roadmap Oct 2026).

## (e) Sources
Desktop wrappers
- https://github.com/tauri-apps/tauri/issues/3117 · https://github.com/tauri-apps/tao/issues/1134 (PR #1135, 2025-08-25) · https://github.com/tauri-apps/tauri/issues/14913 · https://github.com/tauri-apps/tauri/issues/15781
- https://v2.tauri.app/reference/javascript/api/namespacewindow/ · https://docs.rs/tao/latest/tao/window/struct.WindowBuilder.html · https://v2.tauri.app/reference/webview-versions/
- https://github.com/tauri-apps/tauri/discussions/8426 · https://github.com/tauri-apps/tauri/issues/13143 · https://github.com/tauri-apps/tauri/discussions/8524 · https://github.com/tauri-apps/tauri/discussions/6269
- https://github.com/tauri-apps/tauri/issues/10151 · https://github.com/tauri-apps/wry/issues/1308 · https://github.com/tauri-apps/tauri/issues/10981 · https://github.com/tauri-apps/tauri/issues/14369 · https://v2.tauri.app/reference/javascript/api/namespaceevent/
- https://github.com/dsh-tauri/deepseek-harness-desktop/issues/649 · https://github.com/wmww/gtk-layer-shell
- https://www.electronjs.org/docs/latest/api/browser-window · https://www.electronjs.org/docs/latest/api/window-open · https://www.electronjs.org/docs/latest/api/web-contents-view
- https://github.com/electron/electron/issues/50403 (PR #50560, 2026-06-08) · https://github.com/electron/electron/issues/39633 · https://github.com/electron/electron/pull/40307 · https://github.com/electron/electron/issues/36364 · https://github.com/electron/electron/issues/37865
- https://raw.githubusercontent.com/element-hq/element-desktop/develop/src/electron-main.ts · https://raw.githubusercontent.com/element-hq/element-desktop/develop/src/webcontents-handler.ts · https://github.com/element-hq/element-desktop/issues/2479
- https://v3.wails.io/reference/window/ · https://github.com/wailsapp/wails/issues/3834 · https://github.com/wailsapp/wails/issues/4272 · wails `v3/pkg/application/linux_cgo_gtk3.go`
- https://neutralino.js.org/docs/api/window/ · https://github.com/leanflutter/window_manager/issues/538 · https://github.com/flutter/flutter/issues/99597
- https://learn.microsoft.com/en-us/windows/windows-app-sdk/api/winrt/microsoft.ui.windowing.overlappedpresenter.isalwaysontop · https://github.com/dotnet/maui/discussions/9107
- https://forum.qt.io/topic/143381/how-to-get-window-stays-on-top-in-plasma-wayland · https://discuss.kde.org/t/kde-plasma-support-for-qt-windowstaysontophint-flag-in-wayland/3106
- https://github.com/w3c/window-management/blob/main/EXPLAINER_additional_windowing_controls.md · https://developer.chrome.com/docs/iwa/introduction · https://developer.chrome.com/docs/apps/reference/app/window · https://support.google.com/chrome/a/answer/15950395 · https://github.com/WICG/document-picture-in-picture/issues/134
Extensions
- https://github.com/w3c/webextensions/issues/443 · https://groups.google.com/a/chromium.org/g/chromium-extensions/c/4cURyFaVFzM · https://groups.google.com/a/chromium.org/g/apps-dev/c/Lxm_uFTUMZA
- https://www.ghacks.net/2016/10/19/google-removes-panel-support-from-chrome/ · https://www.chromium.org/developers/design-documents/extensions/proposed-changes/apis-under-development/panels/
- https://bugzilla.mozilla.org/show_bug.cgi?id=1519893 · https://bugzilla.mozilla.org/show_bug.cgi?id=274088 · https://arai-a.github.io/window-open-features/firefox.html · https://developer.mozilla.org/en-US/docs/Web/API/Window/open
- https://dev.to/arunmozhi_varman_k/how-i-built-pop-upz-an-always-on-top-floating-web-player-using-chromes-document-pip-api-5544 · https://github.com/AMV0027/Pop-Upz
Browser features
- https://developer.chrome.com/docs/web-platform/document-picture-in-picture · https://chromestatus.com/feature/5755179560337408 (API JSON) · https://wicg.github.io/document-picture-in-picture/ · https://github.com/WICG/document-picture-in-picture/issues/97
- https://bugzilla.mozilla.org/show_bug.cgi?id=2006594 · https://www.phoronix.com/news/Firefox-151 · https://github.com/mozilla/standards-positions/issues/670 · https://github.com/web-platform-dx/developer-signals/issues/260
- https://vivaldi.com/blog/floating-panels/ · https://forum.vivaldi.net/topic/7757/always-on-top-window · https://resources.arc.net/hc/en-us/articles/19235387524503-Little-Arc-Quick-Lookups-Instant-Triaging · https://github.com/zen-browser/desktop/discussions/4633
Matrix ecosystem
- Local: /var/home/t/projects/element/element-web/node_modules/matrix-react-sdk/src/components/views/elements/PersistedElement.tsx ; …/src/components/structures/PipContainer.tsx ; …/src/stores/widgets/StopGapWidget.ts ; …/src/stores/widgets/StopGapWidgetDriver.ts ; …/src/stores/ActiveWidgetStore.ts ; …/src/components/views/elements/AppTile.tsx ; …/src/i18n/strings/en_EN.json ; /var/home/t/projects/element/element-web/src/vector/jitsi/index.ts
- Local: /var/home/t/projects/element-call/src/state/PipLayout.ts ; /var/home/t/projects/marcade/marcade-player/node_modules/matrix-widget-api/src/{interfaces/Capabilities.ts,WidgetApi.ts,ClientWidgetApi.ts,transport/PostmessageTransport.ts,interfaces/StickyAction.ts} ; /var/home/t/projects/marcade/marcade-player/src/widget/driver.ts ; /var/home/t/projects/matrix-spec-proposals (grep: no always_on_screen)
- https://github.com/matrix-org/matrix-spec-proposals/pull/2762 · https://github.com/matrix-org/matrix-spec-proposals/issues/1236 · https://github.com/matrix-org/matrix-spec-proposals/issues/3803
- https://github.com/element-hq/element-call/issues/1229 · https://github.com/element-hq/element-call/issues/120 · https://github.com/element-hq/element-web/issues/24601
- element-hq/element-x-android `ElementCallActivity.kt` · element-hq/element-call-android `ElementCallPictureInPicture.kt` · element-hq/element-x-ios `CallScreen.swift` (gh code search)
- https://github.com/jitsi/jitsi-meet-electron-sdk (`pip/main.js`)
Mini-app ecosystems
- https://developer.chrome.com/blog/document-pip-use-case · https://workspaceupdates.googleblog.com/2024/08/picture-in-picture-in-google-meet-will-open-when-switching-tabs.html · https://support.google.com/meet/answer/13665919
- https://m365admin.handsontek.net/calls-popout-new-window-browser-support-multi-tasking-collaboration-meeting/ · https://chrismenardtraining.com/post/teams-december-2025-pop-out-pin-search-images/
- https://slack.com/help/articles/4402059015315-Use-huddles-in-Slack · https://docs.discord.com/developers/developer-tools/embedded-app-sdk · https://support.discord.com/hc/en-us/articles/360040816151-Go-Live-and-Screen-Share
- https://github.com/telegramdesktop/tdesktop/issues/28335 · https://telegram.org/blog/mini-app-bar-paid-media-and-more · https://cs.help.wechat.com/hc/en-us/articles/13473754818319-How-do-I-enable-floating-windows-for-WeChat
- https://techpress.net/how-to-enable-always-on-top-in-zoom-meetings-app/
