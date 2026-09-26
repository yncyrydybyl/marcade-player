# Marcade widget pop-out spike — Web platform layer

Research date: 2026-09-26. Scope: pure web stack only (no OS windowing, no native wrappers, no browser source-code slices — those are covered by sibling reports).

Legend used throughout:
- **[V]** = verified against a primary source (spec, MDN, chromestatus, Bugzilla, GitHub issue, vendor blog, Chromium source) — URL given inline.
- **[S]** = reported by a secondary source (press, blog, forum) and not independently confirmed.
- **[I]** = my inference from verified facts; not directly stated by any source.

---

## (a) Executive summary — what Marcade can do today on the pure web stack

1. **There is exactly one web API that gives an always-on-top, fully interactive, script-driven window: the Document Picture-in-Picture API (`window.documentPictureInPicture.requestWindow()`).** It ships in Chrome/Edge/Opera since Chrome 116 (Aug 2023) and — new in 2026 — in **Firefox 151 desktop (released 2026-05-19)**. It is desktop-only everywhere (Windows/macOS/Linux/ChromeOS). Safari/WebKit has not implemented it, and on 2026-04-23 Apple's Anne van Kesteren formally proposed resolving WebKit's position as **oppose** (iOS has no OS primitive for interactive always-on-top windows and Apple considers the pattern user-hostile). Chrome for Android does not ship it (chromestatus: "Android: not shipped"), though Chromium source now contains Android-specific constants, so an Android implementation is in tree behind a flag. [V]

2. **The PiP window may contain iframes, including cross-origin ones.** The WICG spec says so verbatim: "The DocumentPictureInPicture Window itself may contain HTMLIFrameElements, even cross-origin HTMLIFrameElements." Real-world extensions (Pop-Upz, CompanionWindow) load third-party sites in iframes inside a Document PiP window. The iframe is interactive (click/type/draw) because the PiP window is a normal top-level document that receives input. [V]

3. **The critical constraint for Marcade: you cannot *move* the existing widget iframe into the PiP window without it reloading.** Moving a node between documents goes through `adoptNode` → remove → insert; the HTML spec's iframe removing steps "destroy a child navigable" (no `unload` fired) and the insertion steps "create a new child navigable", i.e. the widget document is torn down and re-created. This is confirmed by WICG issue #131 "Iframes are reloaded when going into DPIP" (open, unanswered since Nov 2024), by Paul Kinlan's 2019 experiment ("if an iframe is moved in the DOM it is reloaded. Period."), and by MDN's `moveBefore()` docs: the state-preserving atomic move throws `HierarchyRequestError` when "you are trying to move movedNode between two different documents." There is **no proposal** anywhere (WHATWG DOM, WICG) for a cross-document state-preserving move. **Consequence:** the pop-out must be implemented as *create a fresh iframe in the PiP window*, i.e. the widget will re-load and must redo the matrix-widget-api capability handshake. The Marcade host has to treat this like a widget re-mount (same widget ID, re-negotiate capabilities, re-send state). [V]

4. **The postMessage channel changes shape, but still works.** Inside the PiP window, the widget iframe's `window.parent` (and `window.top`) is the **PiP window**, not the Marcade tab. matrix-widget-api (`WidgetApi`) posts to `window.parent`, so messages arrive at the PiP window's `Window`. Because the PiP document is same-origin with the opener and fully scriptable from it (Chrome docs: "Access elements via `documentPictureInPicture.window`"), Marcade's `ClientWidgetApi` transport can simply listen on `pipWindow` (`pipWindow.addEventListener('message', …)`) and `iframe.contentWindow.postMessage(...)` as usual. The widget-side `origin` checks still see marcade.app as the parent origin because the PiP document's origin is the opener's origin. No relay is needed. [I, built on V facts: same-origin PiP document + spec "top-level traversable" + standard `parent` semantics]

5. **Camera/mic and other delegated permissions keep working.** The PiP document is a same-origin top-level document, so the origin's existing permission grants apply, and `<iframe allow="camera; microphone; …">` delegation from the PiP document to the widget works exactly as in the tab. Chrome's own auto-PiP-for-video-conferencing feature depends on `getUserMedia` inside/around PiP windows. `sandbox` attributes are unaffected (spec places no restriction on iframe attributes in the PiP document). [V for permissions model; I for sandbox specifics — see open questions]

6. **Hard limits you must design around (Chrome, verified from spec/Chromium source):** requires transient user activation (click) — an `await` before `requestWindow()` can lose the gesture; one PiP window per tab (a second call closes the first); cannot navigate the PiP document; cannot set position; site-requested size is capped at **25 % of the work area** (`kMaxSiteRequestedWindowSizeRatio = 0.25`), the user can resize up to 80 %; minimum 240×52 px; `requestWindow()` throws inside the PiP window itself and inside iframes; the PiP window closes when the opener tab closes or navigates (even same-origin SPA hard reloads — `history.pushState` is fine); `requestFullscreen()` and `moveTo/moveBy` are disabled in the PiP window. Firefox 151 supports everything except `disallowReturnToOpener`. [V]

7. **On Linux/Wayland the "always on top" guarantee is not delivered by the compositor.** Both Chromium and Firefox PiP windows (video and document) are ordinary toplevels on native Wayland; GNOME/Mutter refuses layer-shell; KDE Plasma 6.5+ and Firefox 141+ have an experimental `xx-pip-v1` protocol behind env vars. Users must manually pin the window. X11/XWayland, Windows and macOS honour always-on-top. [V for Firefox bugs; S for Chromium on Wayland]

8. **Nothing else on the web platform delivers always-on-top.** `window.open` popups cannot be always-on-top in any browser; the Window Management API only places windows on specific screens; Web App Manifest `display_override` has no PiP/always-on-top value (`picture-in-picture` exists only as a CSS `display-mode` media value, set by the Document PiP API); Isolated Web Apps get `unframed` display mode and a ChromeOS-only `window.setShape()` (Chrome 154), but no always-on-top. Video PiP via `canvas.captureStream()` gives an always-on-top window on Chrome, Firefox 153+, and Safari — but it is **non-interactive** (only Media Session buttons). [V]

9. **Recommended web-stack strategy for Marcade:** progressive enhancement. On Chromium ≥ 116 / Firefox ≥ 151 desktop, offer "Pop out" → `requestWindow({width, height})` → build a fresh `<iframe sandbox=… allow=…>` of the widget URL inside `pipWindow.document`, re-bind the widget-api transport to `pipWindow`, replace the in-page slot with a placeholder ("Widget is popped out — click to return"), and on `pagehide` of the PiP window re-create the iframe in the tab (second reload). For stateful widgets (whiteboards etc.) rely on the widget's own server/room state, not on iframe state. On Safari/iOS/Android there is no interactive pop-out; fall back to an in-page floating panel or a non-interactive video PiP mirror. This is exactly the pattern Jitsi shipped in Sept 2026 for their IFrame-API-embedded meetings (host page opens the PiP; the iframe content is *not* moved, a new React tree is portaled into the PiP window and media is re-forwarded). [V for Jitsi; recommendation is mine]

---

## (b) Support matrix (as of 2026-09-26)

| Browser | Document PiP (`requestWindow`) | Version | Always-on-top? | Interactive? | Video PiP (`requestPictureInPicture`) | Always-on-top popup via `window.open`? |
|---|---|---|---|---|---|---|
| Chrome desktop (Win/mac/Linux/ChromeOS) | Yes [V] | 116 (2023-08) [V chromestatus, caniuse] | Yes on Win/macOS/X11; **not on native Wayland** [S Vivaldi forum, Chromium 40285423 title] | Yes (full DOM input) [V spec/Chrome docs] | Yes, 70+ [V caniuse] | No [V MDN] |
| Chrome for Android | **No** [V chromestatus "Android: not shipped"; caniuse: not supported in 152] | — (Android constants exist in Chromium source; press reports 2025 say flag coming to Canary) [V source, S press] | n/a | n/a | Partial (152) [V caniuse] | No |
| Edge desktop | Yes | 116 [V caniuse] | as Chrome | Yes | 79+ | No |
| Opera desktop | Yes | 102 [V caniuse] | as Chrome | Yes | 73+ | No |
| Brave / Vivaldi | Chromium-based; no evidence of the API being disabled — **not verified in a running build** [I] | ≥ Chromium 116 equivalent [I] | as Chrome (Vivaldi forum confirms Wayland problem) | Yes [I] | Yes [S Vivaldi] | No |
| Samsung Internet | No [V caniuse, tested through v30] | — | n/a | n/a | No [V caniuse] | No |
| Firefox desktop | **Yes** [V MDN FF151 notes, Bugzilla 2006594] | 151 (2026-05-19); pref `dom.documentpip.enabled`; everything except `disallowReturnToOpener` [V Bugzilla 1858562] | Yes on Win/macOS/X11; not on native Wayland (Bugzilla 1621261 NEW) [V] | Yes | **Yes, 153** (2026-07-21) [V MDN FF153 notes, caniuse] | No |
| Firefox Android | No [V caniuse 156] | — | n/a | n/a | Partial | No |
| Safari macOS | No [V caniuse through 27.2; WebKit position → oppose proposed 2026-04-23] | — | n/a | n/a | Yes, 13.1+ (`webkitSetPresentationMode` also) [V caniuse] | No |
| Safari iOS/iPadOS | No [V] | — | n/a | n/a | Yes, 14+ (video only, OS PiP) [V caniuse] | No |

Video-PiP-with-canvas trick: always-on-top on every browser that has video PiP, but **input limited to Media Session action buttons** (play/pause/previoustrack/nexttrack, plus hangup/togglemicrophone/togglecamera in Chrome) — no clicks/typing reach page content. [V Chrome docs]

---

## (c) Detailed findings

### 1. Document Picture-in-Picture API

#### 1.1 Spec, explainer, venue
- Spec: WICG Document Picture-in-Picture, https://wicg.github.io/document-picture-in-picture/ (editors from Google; incubated in WICG since Nov 2022 after WebKit objected to the personal-repo venue — WebKit #41 comment by othermaciej 2022-10-08 and steimelchrome 2022-11-01). [V]
- Explainer README: https://github.com/WICG/document-picture-in-picture/blob/main/README.md. Goal: "Allow a website to display arbitrary HTMLElements in an always-on-top window." Non-goals: placeholder content for moved elements; "always-on-top widgets that outlive the webpage." Security rationale for no position control / clamped size: preventing "phishing attacks where a website pops a small always-on-top window over an input element to steal your password." [V]

#### 1.2 Normative constraints (from the spec text, verified)
- **User activation:** `requestWindow()` — "does not have transient activation, throw a NotAllowedError". `resizeTo()/resizeBy()` require transient activation on the PiP window (Chrome 121+, chromestatus 5398995019235328). Focusing the opener from the PiP requires transient activation. [V]
- **Activation propagation:** user activation in the PiP window is usable in the opener and vice versa (Chrome 127, chromestatus 5185710702460928; spec 6.x). [V]
- **One window:** "Any top-level traversable must have at most one document picture-in-picture window open at a time." Chrome docs: a new request replaces the previous one. [V]
- **Top-level only, and not from the PiP itself:** algorithm throws `NotAllowedError` if the caller's navigable "is not a top-level traversable" or if its "Is Document Picture-in-Picture boolean is true". So: no nested PiP, no `requestWindow` from inside an iframe (WICG issue #97, open since 2023-09-27, requests a `picture-in-picture` iframe `allow` directive; no editor response). Chrome error string: "Opening a PiP window is only allowed from a top-level browsing context". [V]
- **Size:** `width`/`height` optional (default 0); both or neither, else `RangeError`; UA "may clamp or ignore". Chromium source (`picture_in_picture_window_manager.cc`): `kMinWindowSize(240, 52)` desktop / `(220, 220)` Android, `kMaxWindowSizeRatio = 0.8` (user resize cap), `kMaxSiteRequestedWindowSizeRatio = 0.25` ("largest fraction of the screen that Document PiP windows can take up by request of the website"), default when unspecified = one-fifth of the work area, `kInitialAspectRatio = 1.0`. [V]
- **Options:** `disallowReturnToOpener` (hint to hide the "back to tab" button; Chrome 124, chromestatus 6223347936657408; **not supported in Firefox 151**), `preferInitialWindowPlacement` (ignore cached bounds; Chrome 130, chromestatus 5183881532932096). [V]
- **Always-on-top:** spec: "Configure pip traversable's active browsing context's window to float on top of other windows." Platform reality: see §1.9. [V]
- **Navigation:** "any window.history or window.location calls that change to a new document will close the PiP window." `moveTo/moveBy` "must be disabled"; `requestFullscreen()` "must be disabled for all elements in document picture-in-picture windows". [V]
- **Lifetime:** "The PiP window will never outlive the opening window… any navigations that change the opener to a new document (even same-origin navigations) will cause the PiP window to close." Closing the opener tab closes the PiP. [V]
- **Origin / opener:** the PiP document is created via "creating a new top-level traversable" with target `_blank` from the opener's browsing context; URL `about:blank`, base URL falls back to the opener's, same origin as the opener, and the origin is shown in the window UI. The opener holds a direct `Window` reference (return value of `requestWindow()` and `documentPictureInPicture.window`) with full DOM access; stylesheets must be copied manually (Chrome docs loop over `document.styleSheets`). [V]
- **Events:** `enter` on `documentPictureInPicture` (only for programmatic entry; not for browser-initiated auto-PiP — MDN), `pagehide` on the PiP window when it closes ("for element recovery"), standard `resize` on the PiP window. CSS `@media (display-mode: picture-in-picture)` applies (Chrome 123). Secure context only. [V]
- **Focus:** Chrome 123+ allows `opener.focus()` from the PiP window with a user gesture (spec §"focus": "giving current system-level focus" to the opener). The PiP window receives keyboard input like any window; when opened by auto-PiP it "is not focused when opened". [V]

#### 1.3 Iframes inside the PiP window
- **Allowed, incl. cross-origin:** spec text "The DocumentPictureInPicture Window itself may contain HTMLIFrameElements, even cross-origin HTMLIFrameElements." [V]
- **Prior art putting third-party iframes in the PiP window:** Pop-Upz (dev.to, 2024) injects `<iframe src="https://example.com" style="width:100%;height:100%">` into `pipWindow.document`; the only blockers found were `X-Frame-Options`/CSP `frame-ancestors` (worked around in the extension via `declarativeNetRequest`), and the transient-activation token being lost by async work before `requestWindow()`. CompanionWindow (Chrome/Edge extension) does the same ("Transforms any webpage into a floating Document PiP window"; source not published — only README/screenshots in the repo). [V for Pop-Upz article; S for CompanionWindow internals]
- **Known Chrome bug with iframes in PiP:** WICG #92 "Support history API for iframes inside Document Picture in Picture" (labelled `chrome-bug`, open since 2023-07-26): `history.back/forward/go` inside an iframe in the PiP window do nothing. Relevant if a widget uses in-iframe history navigation. [V]
- **X-Frame-Options / CSP apply normally** to the widget response; since Marcade already frames the widget in the tab from the same origin (marcade.app), and the PiP document has the same origin, `frame-ancestors` rules that already allow marcade.app continue to work. [I]
- **`sandbox`:** no spec text special-cases sandboxed iframes in PiP; a sandboxed cross-origin iframe in the PiP document behaves as in any top-level document. `allow-popups` inside PiP would open normal popups/tabs from the PiP window. Not tested. [I]

#### 1.4 Moving vs re-creating the iframe (the reload question)
- **HTML spec:** iframe "post-connection steps": "…Create a new child navigable for insertedNode. Process the iframe attributes for insertedNode, with initialInsertion set to true." iframe "HTML element removing steps": "destroy a child navigable given removedNode." with the note "This happens without any unload events firing (the element's content document is destroyed, not unloaded)." https://html.spec.whatwg.org/multipage/iframe-embed-object.html [V]
- **DOM spec / MDN `adoptNode`:** "The adopted node and its subtree are removed from their original document" — i.e. cross-document append = remove + insert = destroy navigable + create navigable = full reload of the widget. https://developer.mozilla.org/en-US/docs/Web/API/Document/adoptNode [V]
- **`Node.moveBefore()` (WHATWG DOM PR #1307, merged 2025-03-07; Chrome 133, Firefox also ships):** preserves iframe documents, focus, dialogs, animations — but is **same-document only**. MDN: `HierarchyRequestError` when "You are trying to move movedNode between two different documents." The blink-dev I2S thread states the cross-document case "is considered a programmer error". The follow-up proposal `moveOrInsertBefore()` (whatwg/dom #1406) does not add cross-document support. **No cross-document state-preserving move exists or is proposed.** [V]
- **WICG #131 "Iframes are reloaded when going into DPIP"** (saghul — Jitsi/8x8 — 2024-11-28, open, no editor reply): moving a container div holding an iframe into the PiP window reloads the iframe; author notes `window.parent` changes and that extra messaging code is needed. [V]
- **Historic "magic iframes":** WebKit bug 32848 landed `remainsAliveOnRemovalFromTree` for `adoptNode`'d iframes in Jan 2010 (RESOLVED FIXED); Paul Kinlan's 2019 retest concluded "if an iframe is moved in the DOM it is reloaded. Period." — the behaviour no longer exists in any current engine. (Removal commit not located — see open questions.) [V for bug + article; the "no longer exists" claim is supported by WICG #131 and MDN moveBefore docs]
- **Jitsi's production answer (2026-09-02 blog):** because "the specification restricts requestWindow() to top-level contexts", "the meeting iframe sends an internal request through the existing IFrame API transport. The embedding page then opens and manages the Document PiP window." The PiP UI is a separate React tree via `createPortal`; the selected video track is forwarded cross-origin over an `RTCPeerConnection`; audio keeps playing from the original iframe. They did **not** move the iframe. [V]

#### 1.5 postMessage topology inside PiP
- The PiP window is its own top-level traversable (spec). An iframe appended to `pipWindow.document` therefore has `window.parent === window.top === pipWindow`. matrix-widget-api's `WidgetApi` sends via `window.parent.postMessage` and validates `event.origin`; the host `ClientWidgetApi`/`PostmessageTransport` listens on the host `window`. For the pop-out, the host must register its `message` listener on `pipWindow` and keep `iframe.contentWindow` as the send target. Origin checks remain valid because the PiP document's origin equals the opener origin. [I from V facts; not exercised in code]
- Listeners registered by the opener on `pipWindow` run in the opener's JS context (same-origin, same agent cluster as a `_blank` auxiliary browsing context). [I]

#### 1.6 Permissions / Permissions-Policy in the PiP window
- The PiP document is a same-origin top-level `about:blank` auxiliary context; permission grants (camera, microphone, etc.) are keyed by origin, so grants for marcade.app apply. Delegation to the widget via `<iframe allow="camera; microphone; display-capture; …">` works as from any top-level document (Chrome requires `allow` for cross-origin iframes since Chrome 64). [V for the general model (MDN Permissions Policy, Chromium "Deprecating Permissions in Cross-Origin Iframes"); I for the PiP specifics — no source discusses `allow` inside PiP explicitly]
- Chrome's auto-PiP for video-conferencing requires the *opener* to be capturing camera/mic via `getUserMedia` (Chrome 120 blog). [V]
- The `picture-in-picture` Permissions-Policy directive governs **video** PiP; the spec for Document PiP does not define a policy-controlled feature. [V MDN; I for absence]

#### 1.7 Newer features 2023-2026 (Chrome unless noted)
- 116: initial ship (desktop). 121: `resizeTo/resizeBy` with gesture. 123: `opener.focus()` from PiP; `display-mode: picture-in-picture`. 124: `disallowReturnToOpener`. 127: user-activation propagation. 130: `preferInitialWindowPlacement`. [V chromestatus/Chrome docs]
- **Auto-PiP:** Chrome 120 — video-conferencing sites with a Media Session `enterpictureinpicture` handler and active camera/mic capture may open Document PiP (inside the handler, no click needed) when the user switches tabs; window opens unfocused and closes when the tab becomes visible again. Chrome 134 — media-playback sites (audible, playing, Media Engagement Index threshold, Safe Browsing) may do the same. Chrome 142 — browser-initiated *video* PiP for sites without a handler. Google Meet auto-PiP on tab switch (Aug 2024) and on screen-share (Dec 2025). [V Chrome blogs, Workspace updates]
- `requestWindow` from inside the PiP: still `NotAllowedError` (spec). `pagehide` remains the close signal (Chrome/MDN). [V]
- Firefox 151 (2026-05-19): ships everything except `disallowReturnToOpener`; has a "Return" button to focus the opener; Nightly-only since 148. Accessibility review flagged screen-magnifier and closure-announcement concerns. [V Bugzilla 1858562, 2006594]

#### 1.8 Media Session integration
- `navigator.mediaSession.setActionHandler('enterpictureinpicture', …)` is the hook for both auto-PiP and the browser-UI PiP button; the handler may call `documentPictureInPicture.requestWindow()`. Not directly relevant for non-media widgets except as a way to get auto-open on tab switch when the widget captures mic/cam (Element Call-style widgets). [V]

#### 1.9 Always-on-top platform reality
- Windows/macOS/X11: honoured. [V implied by Chrome/Firefox docs; no counter-reports found]
- **Native Wayland:** Chromium issue 40285423 "[Picture in Picture] Video PiP does not stay on top of other windows" (title only accessible without login); Vivaldi forum thread confirms for Chromium 124; Firefox Bugzilla 1621261 (NEW since 2020): "any application can't set itself on top of other ones… on Wayland"; `gdk_window_set_keep_above()` is a no-op; experimental `xx-pip-v1` protocol (KDE Plasma 6.5+, Firefox 141+ behind env var; bug 1970372); GNOME/Mutter refuses layer-shell. User workaround: window-manager "Always on top". [V Firefox; S Chromium]

#### 1.10 Standards positions
- **Mozilla** (mozilla/standards-positions #670): labels `position: positive`, `concerns: device independence`; closed 2025-08-20. smaug 2025-08-05: "I think we can be positive on this. The spec might need minor tweaks, but is overall quite reasonable." zcorpan added the device-independence concern ("desktop-only in Chrome… might not be implementable on iOS currently"). emilio 2025-09-30: closing as positive "indicates Mozilla's approval of the API design, unrelated to implementation status"; vinhill: "We're actively working on this". [V]
- **WebKit** (WebKit/standards-positions #41): open since 2022-07-28; labels `concerns: annoyance / device independence / portability / usability`, `venue: WICG`; **no `position:` label as of 2026-09-26**. annevk 2026-04-23: "Colleagues and I suggest we resolve this as position: oppose one week from now… On iOS and iPadOS, system-level picture-in-picture is specifically designed for video content. There is no OS-level primitive for always-on-top windows with arbitrary interactive content and we don't believe they would provide a good user experience. This isn't a limitation we expect to change… we're concerned about the user experience implications of giving websites the ability to create always-on-top windows. This has historically been a source of user-hostile patterns… some of the more significant use cases can be tackled through extensions to the Media Session API." Earlier: eric-carlson 2023-03-31 (iOS PiP is `AVSampleBufferDisplayLayer`; "Media-specific controls are clearly not appropriate for arbitrary web content"); liberato (Chrome) 2023-05-02 floated a "non-interactive Document PiP" option. Last comment mmilo 2026-05-21 (developer disappointment). [V]
- **chromestatus** 5755179560337408 lists Firefox: Positive, Safari: No signal (stale relative to #41). [V]

### 2. Video PiP + canvas trick
- `HTMLVideoElement.requestPictureInPicture()`: Chrome 70+, Edge 79+, Opera 73+, Safari 13.1+ (plus `webkitSetPresentationMode`), Safari iOS 14+, **Firefox 153 desktop (2026-07-21; bug 1463402 reopened after years of WONTFIX; pref `dom.media-pip.enabled`; native and API-triggered PiP kept separate "to prevent websites from blocking Firefox's native PiP")**, Firefox Android/Chrome Android partial, Samsung Internet none. [V caniuse, MDN FF153 notes, Bugzilla]
- Trick: draw the widget's visual state into a `<canvas>`, `canvas.captureStream()` → `<video srcObject>` → `requestPictureInPicture()` (Chrome 71+ for MediaStream video; Chrome 74+ Media Session controls). Chrome docs: the PiP window is non-interactive for user content; only Media Session actions (play/pause/previoustrack/nexttrack; Chrome adds hangup/togglemicrophone/togglecamera for conferencing) render as buttons. A cross-origin iframe cannot be drawn to a canvas (tainting; `drawImage` does not accept iframes at all), so the *widget itself* would have to render into a canvas and stream it — not viable for arbitrary third-party widgets. Spotify used this "canvas hack" before Document PiP and abandoned it. [V Chrome docs, Spotify case study]
- Firefox's own PiP toggle (UI-driven) has existed since Firefox 68 for any `<video>`; only since 153 can scripts trigger it. [V caniuse "partial 68-152"]

### 3. Popups, Window Management, manifest, IWAs
- `window.open` features honoured in 2026 (MDN): `popup`, `width/height` (min 100), `left/top` (clamped on-screen), `noopener`, `noreferrer`; legacy `menubar/toolbar/location/status/resizable/scrollbars` "only have the effect of requesting a popup". No always-on-top feature exists. [V]
- Window Management API (`getScreenDetails()`, multi-screen placement, `requestFullscreen({screen})`): Chromium-only, permission-gated; no always-on-top. [V MDN]
- Web App Manifest `display_override` values: `browser`, `fullscreen`, `minimal-ui`, `standalone`, `tabbed`, `window-controls-overlay` (plus IWA-only `unframed`/`borderless`). `picture-in-picture` is only a CSS `display-mode` media value "when the app has been put in Picture-in-Picture mode by the Document Picture-in-Picture API" — not a manifest value. No PWA always-on-top / companion-window proposal was found in WICG or W3C; the only "companion window" artefacts are extensions built on Document PiP. [V MDN; absence = searched, not found]
- Isolated Web Apps: `unframed` display mode (Intent to Ship on blink-dev), Window Shape API `window.setShape()` (Chrome 154, 2026-09-22, ChromeOS allowlist only, needs `window-management` permission). Nothing like `setAlwaysOnTop`; the only historical always-on-top API was `chrome.app.window` (Chrome Apps, 2013, deprecated). [V Chrome 154 notes, chromium.org IWA docs]

### 4. Prior art with interactive Document PiP
| Product | How the PiP is populated | Iframe involved? | Source |
|---|---|---|---|
| Google Meet | Native Meet UI in Document PiP; auto-PiP on tab switch (2024-08) and on screen share (2025-12); Meet in Docs sidebar | No | Workspace updates blog [V] |
| Spotify Web Miniplayer | React `createPortal()` into `pipWindow`, `cloneStyles()`, state via `useState` + `pagehide`; replaced canvas hack | No | Chrome blog 2024-05-13 [V] |
| TikTok Floating Player | Document PiP (details not public) | No | beaufortfrancois in WebKit #41, 2024-07-31 [V] |
| YouTube Music | Only third-party extensions found; no first-party statement | — | [S] |
| Jitsi Meet (GSoC 2026, shipped 2026-09-02, `pip.enableBrowserPiP`) | React portal; for IFrame-API embeds the **host page** opens the PiP on request from the iframe; video re-forwarded via RTCPeerConnection; WebKit fallback = video PiP; Electron keeps video PiP | Yes — embedding case solved without moving the iframe | Jitsi blog [V] |
| LearnHTMLCSS.online | `pipWindow.document.documentElement.innerHTML` copy of preview | No | Chrome blog 2025-03-04 [V] |
| Dyte video calls demo (2023) | Moves DOM node `pipWindow.document.body.appendChild(elem)` | No | dev.to [V] |
| Pop-Upz / CompanionWindow extensions | New `<iframe src=third-party>` inside PiP; strip XFO/CSP via DNR | **Yes, cross-origin** | dev.to / GitHub [V/S] |
| react-document-picture-in-picture (martinshaw), usePip hook | Portal-based React components; clone stylesheets | No | GitHub / dev.to [S — README not fully read] |
| Element Call / Element Web | **No Document PiP usage found** (`gh search code documentPictureInPicture` in element-hq/element-call and element-web → 0 hits, 2026-09-26). Element Web's call "PiP" is an in-page floating panel. | — | gh code search [V] |

Pattern: apps that own the UI use React portals (re-render, don't move DOM); nobody moves an existing iframe — they create a new one or forward media.

### 5. Timeline and outlook
- 2022-07: Chrome requests positions; WebKit raises venue/portability/use-case concerns. 2022-11: moved to WICG. 2023-02: Chrome 111 origin trial. 2023-08: Chrome 116 ships desktop; I2S: Android not pursued ("no interest… for an inputless document PiP on Android"). 2023-10 → 2024-10: Chrome 121/123/124/127/130 refinements. 2025-02: Chrome 134 auto-PiP for media. 2025-08-20: Mozilla positive. 2025-12: Firefox 148 Nightly implementation (bug 1858562). 2026-04-23: WebKit proposes oppose. 2026-05-19: Firefox 151 ships. 2026-07-21: Firefox 153 ships video PiP API. 2026-09-02: Jitsi ships Document PiP. [V]
- Interop 2026 focus areas do not include any PiP API (20 focus areas, 4 investigations checked); no PiP proposal located in the interop repo. Document PiP will not be Baseline while Safari refuses. [V]
- Android: chromestatus "not shipped"; Chromium source contains `kMinWindowSize(220, 220)` under an Android `#if`, and 2025 press reported an Android flag heading to Canary — treat as "in development, no shipping date". [V source; S press]
- Safari: expect **no** implementation; Apple points to Media Session extensions instead. iOS PWAs cannot even do video PiP from Home Screen web apps (WebKit bug 303885). [V]

---

## (d) Open questions / not verified
1. **Behaviour of `sandbox` flags and `allow-popups-to-escape-sandbox` for iframes inside a PiP window** — no source; needs a hands-on test in Chrome and Firefox 151.
2. **Whether Firefox 151 honours `allow=` delegation and permission prompts inside the PiP document** the same way Chrome does; Bugzilla flagged only a11y issues.
3. **Chromium on native Wayland:** issue 40285423 could not be read without login; the always-on-top failure is confirmed only by a Vivaldi forum thread for Chromium 124 and by analogy with Firefox's Wayland bugs.
4. **Brave/Vivaldi:** no primary source states Document PiP is enabled or disabled; assumed inherited from Chromium.
5. **Exact commit that removed WebKit's 2010 "live iframe on adoptNode"** behaviour — not located; the modern behaviour (reload) is however established by MDN/WICG #131/Kinlan.
6. **Keyboard focus edge cases** (IME, global shortcuts, `pipWindow.focus()`) inside PiP — no primary source beyond Chrome 123 `focus()` notes.
7. **Whether matrix-widget-api's origin/`parent` assumptions hold** in the PiP topology — reasoned in §1.5, not executed. A 30-line prototype (open PiP, append widget iframe, bind transport to `pipWindow`) would settle §1.5, §1.6 and item 1.
8. **Chrome Android ETA** — press only.
9. **mspoweruser (2025-05) article** on Android Document PiP returned HTTP 403; its claims are included only via search snippets.

---

## (e) Sources
Specs / standards
- WICG Document PiP spec — https://wicg.github.io/document-picture-in-picture/
- WICG explainer — https://github.com/WICG/document-picture-in-picture/blob/main/README.md
- WICG issue #131 Iframes reloaded — https://github.com/WICG/document-picture-in-picture/issues/131
- WICG issue #97 open from iframes — https://github.com/WICG/document-picture-in-picture/issues/97
- WICG issue #92 history API in iframes — https://github.com/WICG/document-picture-in-picture/issues/92
- WICG issue list (iframe) — https://github.com/WICG/document-picture-in-picture/issues?q=iframe
- HTML spec iframe insertion/removal — https://html.spec.whatwg.org/multipage/iframe-embed-object.html
- WHATWG DOM PR #1307 moveBefore — https://github.com/whatwg/dom/pull/1307
- WHATWG DOM #1406 moveOrInsertBefore — https://github.com/whatwg/dom/issues/1406
- blink-dev I2S moveBefore — https://groups.google.com/a/chromium.org/g/blink-dev/c/YE_xLH6MkRs
- MDN Element.moveBefore — https://developer.mozilla.org/en-US/docs/Web/API/Element/moveBefore
- MDN Document.adoptNode — https://developer.mozilla.org/en-US/docs/Web/API/Document/adoptNode
- Mozilla standards-positions #670 — https://github.com/mozilla/standards-positions/issues/670
- WebKit standards-positions #41 — https://github.com/WebKit/standards-positions/issues/41 (comments via https://api.github.com/repos/WebKit/standards-positions/issues/41/comments)
- Interop 2026 README — https://github.com/web-platform-tests/interop/blob/main/2026/README.md
- web-platform-dx developer-signals #260 — https://github.com/web-platform-dx/developer-signals/issues/260

Chrome / Chromium
- chromestatus Document PiP — https://chromestatus.com/feature/5755179560337408 (JSON: https://chromestatus.com/api/v0/features/5755179560337408)
- chromestatus disallowReturnToOpener (124) — https://chromestatus.com/feature/6223347936657408
- chromestatus preferInitialWindowPlacement (130) — https://chromestatus.com/feature/5183881532932096
- chromestatus resize with gesture (121) — https://chromestatus.com/feature/5398995019235328
- chromestatus activation propagation (127) — https://chromestatus.com/feature/5185710702460928
- blink-dev Intent to Ship Document PiP — https://groups.google.com/a/chromium.org/g/blink-dev/c/JTPl7fM64Lc
- Chrome docs Document PiP — https://developer.chrome.com/docs/web-platform/document-picture-in-picture
- Chrome blog auto-PiP conferencing (120) — https://developer.chrome.com/blog/automatic-picture-in-picture
- Chrome blog auto-PiP media (134) — https://developer.chrome.com/blog/automatic-picture-in-picture-media-playback
- Chrome blog future of PiP (2023) — https://developer.chrome.com/blog/the-future-of-picture-in-picture
- Chrome blog Document PiP use case — https://developer.chrome.com/blog/document-pip-use-case
- Chrome blog Spotify miniplayer — https://developer.chrome.com/blog/spotify-picture-in-picture
- Chrome docs video PiP / canvas / Media Session — https://developer.chrome.com/blog/watch-video-using-picture-in-picture
- Chrome blog moveBefore — https://developer.chrome.com/blog/movebefore-api
- Chromium source PiP window manager — https://chromium.googlesource.com/chromium/src/+/main/chrome/browser/picture_in_picture/picture_in_picture_window_manager.cc
- Chrome 154 release notes (IWA Window Shape) — https://developer.chrome.com/release-notes/154
- Chromium IWA launching features — https://www.chromium.org/blink/launching-features/isolated-web-apps/
- blink-dev I2S Unframed display mode for IWAs — http://www.mail-archive.com/blink-dev@chromium.org/msg16969.html
- Chromium issue 40285423 (Wayland video PiP not on top) — https://issues.chromium.org/issues/40285423
- Chromium deprecating permissions in cross-origin iframes — https://www.chromium.org/Home/chromium-security/deprecating-permissions-in-cross-origin-iframes/

Firefox
- Bugzilla 1858562 Implement Document PiP — https://bugzilla.mozilla.org/show_bug.cgi?id=1858562
- Bugzilla 2006594 Enable Document PiP in release (151) — https://bugzilla.mozilla.org/show_bug.cgi?id=2006594
- Bugzilla 1463402 video PiP API (153) — https://bugzilla.mozilla.org/show_bug.cgi?id=1463402
- Bugzilla 1758231 (dup) — https://bugzilla.mozilla.org/show_bug.cgi?id=1758231
- Bugzilla 1621261 Wayland PiP not on top — https://bugzilla.mozilla.org/show_bug.cgi?id=1621261
- MDN Firefox 151 release notes — https://developer.mozilla.org/en-US/docs/Mozilla/Firefox/Releases/151
- Firefox 151.0 release notes — https://www.firefox.com/en-US/firefox/151.0/releasenotes/
- MDN Firefox 153 release notes — https://developer.mozilla.org/en-US/docs/Mozilla/Firefox/Releases/153

Support tables / MDN
- caniuse Document PiP — https://caniuse.com/mdn-api_documentpictureinpicture
- caniuse video PiP — https://caniuse.com/picture-in-picture
- MDN Document PiP API — https://developer.mozilla.org/en-US/docs/Web/API/Document_Picture-in-Picture_API
- MDN Window.open — https://developer.mozilla.org/en-US/docs/Web/API/Window/open
- MDN Window Management API — https://developer.mozilla.org/en-US/docs/Web/API/Window_Management_API
- MDN display-mode — https://developer.mozilla.org/en-US/docs/Web/CSS/@media/display-mode
- MDN display_override — https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest/Reference/display_override
- MDN Permissions-Policy — https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Permissions_Policy

WebKit
- WebKit bug 32848 live iframe adoptNode (2010) — https://bugs.webkit.org/show_bug.cgi?id=32848
- WebKit bug 303885 PiP in iOS Home Screen web apps — https://bugs.webkit.org/show_bug.cgi?id=303885
- WebKit feature status retired notice — https://webkit.org/status/

Prior art / secondary
- Jitsi blog Document PiP (2026-09-02) — https://jitsi.org/blog/introducing-document-pip-for-browser-meetings/
- Jitsi GSoC 2026 ideas — https://github.com/jitsi/gsoc-ideas/blob/master/2026/README.md
- Google Workspace: Meet auto-PiP on tab switch — https://workspaceupdates.googleblog.com/2024/08/picture-in-picture-in-google-meet-will-open-when-switching-tabs.html
- Google Workspace: Meet auto-PiP on screen share — https://workspaceupdates.googleblog.com/2025/12/automatic+picture-in-picture+in+Meet.html
- Paul Kinlan adoptNode/magic iframes — https://paul.kinlan.me/creating-a-popout-iframe-with-adoptnode-and-magic-iframes/
- Pop-Upz (iframe inside Document PiP) — https://dev.to/arunmozhi_varman_k/how-i-built-pop-upz-an-always-on-top-floating-web-player-using-chromes-document-pip-api-5544
- CompanionWindow extension — https://github.com/Give-Freely/CompanionWindow
- Dyte Document PiP in video calls — https://dev.to/dyte/playing-with-the-new-document-picture-in-picture-api-in-video-calls-3hmi
- "Document PiP is a window, not a video" — https://dev.to/leobaniak/document-picture-in-picture-is-a-window-not-a-video-4bk5
- react-document-picture-in-picture — https://github.com/martinshaw/react-document-picture-in-picture
- Vivaldi forum: PiP not on top on Wayland — https://forum.vivaldi.net/topic/97794/picture-in-picture-window-in-wayland-does-not-stays-on-top-of-other-windows
- Phoronix Firefox 151 — https://www.phoronix.com/news/Firefox-151
- mspoweruser Chrome Android Document PiP (403 at fetch time) — https://mspoweruser.com/chrome-for-android-prepares-picture-in-picture-support-for-documents/
- Android Police (2023, Chrome 111 trial) — https://www.androidpolice.com/google-chrome-picture-in-picture-mode-advanced-features/
- Element Call repo (no Document PiP usage found via gh code search) — https://github.com/element-hq/element-call
