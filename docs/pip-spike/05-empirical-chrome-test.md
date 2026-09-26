# 05 — Empirical test: Document Picture-in-Picture with a cross-origin sandboxed widget iframe

Date: 2026-09-26. Machine: Fedora 44, GNOME Shell/Mutter 50.4 on Wayland, screen 2880x1920 @ fractional scale 1.6 (wl_output scale 2).
Browsers actually exercised:

| Browser | How driven | Notes |
|---|---|---|
| Chromium 149.0.7827.55 (Playwright 1.61.1 bundled "chromium", headed) | `run.js` via `chromium.launch({headless:false})`, `page.click()` for activation | `--enable-features=DocumentPictureInPictureAPI` passed, not needed |
| **Google Chrome 154.0.8037.57** (Flatpak `com.google.Chrome`, headed, separate `--user-data-dir`, `--remote-debugging-port=9333`) | `run-cdp.js` via `chromium.connectOverCDP` | `WAYLAND_DEBUG=client` captured to `proto/chrome154.log` |
| **Firefox 156.0.1** (Flatpak `org.mozilla.firefox`, headed, fresh `--profile`, `--remote-debugging-port 9444`) | `bidi.js`: hand-written WebDriver BiDi client (Node 25 global WebSocket), real `input.performActions` pointer click | `WAYLAND_DEBUG=client` captured to `proto/firefox156.log` |
| Firefox 156.0.1 headless, three fresh profiles | `ffprobe.html` POSTs results to `/report` | default prefs / `dom.documentpip.enabled=true` / `=false` |

Everything below marked **VERIFIED** was observed in logs/screenshots on this machine; **ASSUMED** is inference.

## Files (all under `proto/`)

`docs/pip-spike/proto/`

- `server.js` — one Node process, two origins: host `http://127.0.0.1:8781`, widget `http://localhost:8782` (+ `POST /report` → `report.log`).
- `host.html` — embeds `widget.html` in `<iframe sandbox="allow-forms allow-popups allow-popups-to-escape-sandbox allow-same-origin allow-scripts allow-presentation allow-downloads" allow="camera; microphone; display-capture; clipboard-write; picture-in-picture">`; buttons A/B/C/E; logs to `window.__log`/`window.__events`; listens for `message` on the host window AND on `pipWin`.
- `widget.html` — logs instance id + `sessionStorage` load counter, `window.parent`/`top`/`referrer`/`ancestorOrigins`; heartbeats to `window.parent` every 1 s; answers `ping`/`probe` (permissions.query camera/mic, enumerateDevices, `window.open`, `alert()` [sandbox: allow-modals missing], `top.location=` [sandbox: allow-top-navigation missing], Permissions-Policy `allowsFeature('camera')`).
- `run.js` (Playwright Chromium), `run-cdp.js` (Chrome 154 via CDP), `bidi.js` (Firefox 156 via BiDi), `ffprobe.html`.
- Results: `out-{A,B,C,E}/` (Chromium 149), `out-chrome154-{A,B,C,E,HOLD}/` (Chrome 154), `out-firefox-btn{A,B,C,E}/` (Firefox 156). Each has `console.txt` (or `bidi-events.json`), `N-*.json` (structured host log) and `N-*.png` screenshots; `pip-page.png` = screenshot of the PiP document itself.
- Wayland logs: `chrome154.log`, `wl-pip.log` (Chrome, lines while PiP was open), `firefox156.log`.

## Test A — move the EXISTING iframe into the PiP window (`pipWin.document.body.appendChild(iframe)`)

**VERIFIED in Chromium 149, Chrome 154 and Firefox 156 — identical outcome:**

1. **The iframe reloads.** Host `load` counter goes 1 → 2, the old widget instance fires `pagehide` + `unload` (`persisted:false`), a new instance id appears. Chrome 154 log:
   ```
   [host] A: appendChild ok {"connected":true,"ownerIsPip":true,"cwNull":false}
   [widget w479fw] pagehide / unload
   [host] iframe load event {"loads":2,"inDoc":"pip","connected":true}
   [host] A: after 1500ms {"loads":2,"loadsDelta":1,...,"lastHbHost":{"inst":"w479fw"},"lastHbPip":{"inst":"8muj7y"}}
   ```
   Firefox 156: `A: after 1500ms {"loads":2,"loadsDelta":1,...}` — same. Adopting an `<iframe>` into another document is a full navigation; any widget state (matrix-widget-api handshake, WebRTC calls, etc.) is lost.
2. **`window.parent` of the widget is now the PiP window, not the host.** After the move the host `window` listener receives no more widget heartbeats (`lastHbHost` stays at the old instance) while `pipWin.addEventListener('message')` receives `loaded`, `hb`, `pong`, `probe` from the new instance. In the widget, when the host sends via `iframe.contentWindow.postMessage(...)`, `ev.source === window.parent` is **false** (`srcIsParent:false, srcIsTop:false`, `ev.origin` = host origin) — matrix-widget-api's `event.source !== window.parent`-style checks would reject host messages unless the host relays through `pipWin`.
3. **Host can still reach the widget**: `iframe.contentWindow.postMessage` from the host document works (`GOT from host: {"type":"ping"...}` logged inside the widget), and the widget's reply lands on `pipWin`. The host must therefore (a) listen on `pipWin` and (b) either keep sending from the host document (widget sees a foreign `source`) or send from `pipWin` (`pipWin.postMessage` is not needed — sending is fine from either document; the *source identity* is what changes).
4. **`sandbox` and `allow` still apply inside the PiP** (Chrome 154 console, from the PiP document):
   ```
   error: Ignored call to 'alert()'. The document is sandboxed, and the 'allow-modals' keyword is not set.
   error: Unsafe attempt to initiate navigation for frame with origin 'http://127.0.0.1:8781' from frame with URL 'http://localhost:8782/widget.html'. The frame attempting navigation of the top-level window is sandboxed, but the flag of 'allow-top-navigation' or 'allow-top-navigation-by-user-activation' is not set.
   ```
   Probe result in PiP (Chrome 154): `permCamera:"prompt", permMic:"prompt", enumerateDevices:"3 devices, kinds=audioinput,videoinput,audiooutput", popup:"OPENED", permissionsPolicyCamera:true, permissionsPolicyPip:true, permClipboardWrite:"granted", alertMs:0, topNav:"ERR:SecurityError"`. So `allow="camera; microphone"` is honoured (Permissions-Policy delegation intact, state `prompt` = not blocked), `allow-popups` works (`window.open` returned a window; Playwright saw an extra page), `allow-modals`/`allow-top-navigation` absent → blocked. Firefox 156 probe: `permCamera:"prompt", permMic:"prompt", enumerateDevices:"2 devices", popup:"OPENED", topNav:"ERR:SecurityError:The operation is insecure."`, `alertMs:0` (no `featurePolicy` API in Firefox, so `allowsFeature` = n/a). Not tested: actually acquiring a camera via `getUserMedia` (would show a permission prompt; ASSUMED it prompts normally because `permissions.query` = `prompt` and policy = allowed).
5. **Moving the iframe BACK to the host reloads it again** (`back: loads delta 1`, third instance id) in all three browsers.

## Test B — create a FRESH iframe inside `pipWin.document`

**VERIFIED (all three):** works as expected; the widget loads once (in the PiP), `window.parent === pipWin`, heartbeats/`pong`/`probe` arrive on the `pipWin` `message` listener (`PIP-WINDOW got {"type":"pong"...}`), host→widget via `iframe.contentWindow.postMessage` works, sandbox/allow behave exactly as in A. This is the clean pattern: for pop-out, *create* the iframe in the PiP document and route matrix-widget-api's transport to `pipWin` (listen on `pipWin`, and note `ev.source` must equal `pipWin` from the widget's view, i.e. host must send with `pipWin` as the source — simplest is to run the widget-driver code in the PiP document or to call `iframe.contentWindow.postMessage` from a function executed in `pipWin`'s realm; from the widget's perspective only `event.source` matters, which is the *sending window*).

## Test C — `Node.moveBefore()` across documents

**VERIFIED:**
- Chromium 149 and Chrome 154: `pipWin.document.body.moveBefore(iframe, null)` throws `HierarchyRequestError` (code 3): **"Failed to execute 'moveBefore' on 'Element': State-preserving atomic move cannot be performed on nodes participating in an invalid hierarchy."**
- Firefox 156: `HierarchyRequestError`: **"Element.moveBefore: Different root node."**
- Sanity check C2: *same-document* `moveBefore` of the iframe into another container does **not** reload it (loads stayed 1) in all three browsers — whereas same-document `appendChild` re-insertion **does** reload (seen in the C run's "move back": `loads` 1 → 2). So `moveBefore` is the state-preserving primitive within one document, but there is no cross-document state-preserving move.

## Test D — canvas/video mirror

Not built. ASSUMED (by construction): a `<canvas>`/`<video>` mirror in the PiP is non-interactive and there is no API to capture a cross-origin iframe's pixels (`getDisplayMedia` would capture the whole tab/screen with a user prompt). Not a viable widget pop-out.

## Test E — what the widget sees; PiP lifecycle

**VERIFIED (all three browsers):** inside the PiP the widget reports
`referrer: ""` (was `http://127.0.0.1:8781/` in the tab), `location.ancestorOrigins: ["http://127.0.0.1:8781"]` (PiP document is same-origin with the opener), `window.parent === window.top` (true; the PiP is its own top-level browsing context: `pipWin.top === pipWin`), `window.opener` = null in the widget, `top.location`/`parent.location` → `SecurityError` (cross-origin). `pipWin.opener === window` (host), `pipWin.location.href === "about:blank"`, `pipWin.origin` = host origin. `'documentPictureInPicture' in window` is also true *inside the widget* (Chrome and Firefox) — a widget could theoretically open its own PiP given activation.

**Chrome 154 sessionStorage** in the PiP-hosted widget started at the opener tab's value (`loadCount` 2, i.e. copied like `window.open`) but writes there did not propagate back (after moving back the tab copy still showed 2 → ASSUMED separate copy per top-level context). Firefox 156: fresh `sessionStorage` (`loadCount` 1) in the PiP.

**Opener navigates → PiP closes** VERIFIED: Chromium 149/Chrome 154: after `page.goto()` on the host tab the PiP page is closed (`[ctx] PAGE CLOSED url=about:blank`; ctx.pages() no longer lists it). Firefox 156: `pipWin pagehide {"persisted":false}` + `pipWin unload` logged and the top-level `about:blank` context is destroyed; the browsing-context tree afterwards contains only the navigated tab. `pipWin.close()` from the host also fires `pagehide`/`unload` on `pipWin` in all browsers. Closing the whole tab was not separately tested (ASSUMED same as navigation).

`documentPictureInPicture` `enter` event fired in Firefox (logged); in Chrome the listener was attached after `requestWindow()` resolved so it was not observed (ASSUMED it fires per spec).

Requested size `{width:400,height:300}`: Firefox honoured it (`innerWidth 401→400, innerHeight 301`). Chrome 154 reported `innerWidth 856 x 622` right after open and the PiP screenshot is 1141x829 CSS px (Chromium 149 under Playwright: 900x700 = emulated viewport). Chrome's Wayland log shows `set_min_size(240,86)`/`set_max_size(1684,1108)` on the PiP toplevel. Unexplained — possibly Wayland fractional-scale (1.6) handling; noted as OBSERVED, not investigated further.

## Playwright practicalities (VERIFIED)

- Document PiP works headed via Playwright with `page.click()` as activation; `'documentPictureInPicture' in window` was `true` in Chromium 149 without any flag. Headless was not tried (headed display available).
- Playwright **does** expose the PiP window as a new `Page` in the context (`url === 'about:blank'`, `viewportSize() === null` over CDP); `page.screenshot()` on it works (`out-*/pip-page.png`). Console messages from the PiP document and from iframes inside it are also delivered to the *host* page's `console` events.
- `chromium.connectOverCDP` to the Flatpak Chrome 154 (`--remote-debugging-port`) works; `page.goto('chrome://version')` over CDP hung (unrelated).

## Firefox 156 (VERIFIED)

- `'documentPictureInPicture' in window` is **TRUE by default** (fresh profile, no flags): `{"docPip":true,"docPipType":"object","videoRequestPip":"function","pictureInPictureEnabled":true,"moveBefore":"function"}`. Headless `requestWindow()` without a click → `NotAllowedError: DocumentPictureInPicture.requestWindow: Document Picture-in-Picture requires user activation`. With a real BiDi click, headed, it opened a real PiP window and all A/B/C/E tests passed as described above.
- Kill switch: `dom.documentpip.enabled` (found in `libxul.so` strings; setting `user_pref("dom.documentpip.enabled", false)` → `docPip:false`). Not present in `greprefs.js`/`firefox.js` text prefs (StaticPrefList default, compiled in).
- `HTMLVideoElement.prototype.requestPictureInPicture` exists (`function`).
- Video-PiP prefs (`unzip -p .../lib/firefox/omni.ja greprefs.js` and `browser/omni.ja defaults/preferences/firefox.js`): `media.videocontrols.picture-in-picture.enabled` (false in toolkit, **true** in browser), `.video-toggle.enabled` true, `.audio-toggle.enabled`, `.playback-speed.enabled` false, `.keyboard-controls.enabled`, `.urlbar-button.enabled`, `.enable-when-switching-tabs.enabled` false, `.auto-close.enabled` true (`.auto-close.timeoutMs` 1000), `.display-text-tracks.*`, `.improved-video-controls.enabled`, `.respect-disablePictureInPicture`, `.video-toggle.min-video-secs` 45, `.video-toggle.position` right, `.video-toggle.visibility-threshold` 1.0.
- Firefox-specific in tests: `document.featurePolicy` absent, `permissions.query({name:'clipboard-write'})` → TypeError (unsupported name).

## GNOME Wayland: is the PiP window always-on-top?

- **Chrome 154 runs on native Wayland here** — VERIFIED: the gpu-process command line carries `--ozone-platform=wayland`, the browser process speaks Wayland directly (`WAYLAND_DEBUG=client` log from the Chrome process shows `wl_display#1.get_registry`, `xdg_wm_base.get_xdg_surface`, ...), and `xdotool search --name/--class` finds **no** Chrome windows (nothing on XWayland). Same for Firefox 156 (`xdg_toplevel ... set_app_id("org.mozilla.firefox")`).
- **Could NOT verify keep-above state from the shell**: `org.gnome.Shell.Eval` returns `(false, '')` (disabled), `org.gnome.Shell.Introspect.GetWindows` → `AccessDenied: GetWindows is not allowed`, `org.gnome.Shell.Screenshot.Screenshot` → `AccessDenied`, no `gnome-screenshot`/`grim` installed, no window-introspection extension enabled (`gnome-extensions list`). `xprop` is useless (no XWayland windows).
- **What the protocol log shows (VERIFIED):** the compositor advertises `xdg_toplevel_tag_manager_v1` (and libmutter-50 contains `set_toplevel_tag`/`xdg_toplevel_tag_manager_v1`). **Neither Chrome 154 nor Firefox 156 binds `xdg_toplevel_tag_manager_v1`** (bound globals: Chrome → `gtk_shell1`, `zxdg_exporter_v2`, `xdg_wm_base`, `xdg_activation_v1`, ...; Firefox → same set, no tag manager). While the PiP was open, Chrome created a plain toplevel: `xdg_toplevel#108.set_app_id("google-chrome")`, `set_title("host")`, `set_min_size(240,86)`, `set_max_size(1684,1108)`, **no `set_parent`, no `set_tag`, no keep-above of any kind** (`gtk_surface1` has no keep-above request; only `xdg_activation` token requests for focus). Firefox's PiP toplevel likewise: `set_parent(nil)`, `set_title("Mozilla Firefox")`, `set_app_id("org.mozilla.firefox")`, min/max size only.
- **Conclusion (ASSUMED from the above, strongly supported):** on GNOME Wayland there is no protocol path by which the browser requested always-on-top for the Document-PiP window, so Mutter treats it as an ordinary toplevel → **not always-on-top** (unlike X11/Windows/macOS where Chrome sets the window as always-on-top). The Wayland toplevel-tag path that would allow compositors to keep PiP windows above (Mutter 50 supports the protocol) is not used by Chrome 154 or Firefox 156 on this machine. Not verified by actually stacking windows/screenshotting (all screenshot/introspection APIs were locked down).

## Bottom line for Marcade

- Popping a live widget iframe out via Document PiP **always reloads the widget** (A) — there is no cross-document move without navigation (`moveBefore` refuses cross-document, C). Pop-out therefore means: create a new iframe in `pipWin.document` (B), re-run the widget-api handshake, and route the transport to `pipWin` (listen for `message` on `pipWin`; widget's `window.parent`/`event.source` is `pipWin`). Moving back reloads again.
- Sandbox + `allow` attributes keep working in the PiP; camera/mic remain delegable; popups work.
- PiP window dies with opener navigation/close; the host must handle `pipWin` `pagehide` and re-embed.
- Firefox 156 supports Document PiP by default (pref `dom.documentpip.enabled`), so feature detection, not UA sniffing, should gate the feature.
- On GNOME Wayland (this setup) the PiP window is very likely **not** kept above other windows (no keep-above/tag request seen); the main UX promise of PiP is compositor-dependent on Linux.
