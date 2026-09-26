# PiP / floating-widget research — slice 03: MOBILE (Android, iOS/iPadOS)

Date of research: 2026-09-26. Scope: can a Marcade widget (cross-origin sandboxed iframe, matrix-widget-api) float over other apps on a phone/tablet, ideally fully interactive, (a) as a pure web app / PWA and (b) inside a native shell.

Legend for confidence: **[verified]** = read on the primary source listed; **[secondary]** = only trade press / blog; **[unverified]** = could not confirm; **[local]** = read from the local Element X checkouts.

---

## (a) Executive summary

**Android**

- **Pure web / PWA: no interactive floating today.** Chrome for Android only supports *video* PiP (`HTMLVideoElement.requestPictureInPicture()`, shipped Chrome 105, 2022) which is Android's system PiP mode (read-only). **Document Picture-in-Picture is desktop-only** (Chrome 116+, chromestatus explicitly: "Android: Not supported", with the note that Android's APIs "don't easily support always-on-top windows with arbitrary interaction"). Trade press (May 2026) reports Google has started adding a Document-PiP flag for Chrome Android, but it is not shipped and there is no chromestatus/Intent-to-Ship for Android **[secondary]**. Firefox Android and Samsung Internet do not expose the JS PiP API at all. Android WebView does not support the web PiP API. So on the web the ceiling is: render the widget's *visual state* into a `<video>` (canvas capture) and PiP that — non-interactive. A PWA/TWA behaves like a Chrome tab here.
- **Native shell, phones (Android 8–16): the only *interactive* over-other-apps surfaces are (1) Bubbles and (2) SYSTEM_ALERT_WINDOW overlays.** Activity PiP (`enterPictureInPictureMode`) is explicitly *not interactive*: "When an activity is in PiP mode, by default it doesn't get input focus" / AOSP: "doesn't directly receive touch input or window focus"; only up to 3 `RemoteAction` buttons plus system controls. A WebView inside a PiP activity therefore renders but cannot be tapped. This is exactly what Element X Android and legacy Element Android do for Element Call (WebView + PiP layout, hang-up action).
  - **Bubbles (Android 11+)** are a real Activity in a floating, resizable, *fully touch-interactive* window and can host a WebView. Cost: the app must post a *conversation* notification (long-lived shortcut + `Person` + `BubbleMetadata`), the user must opt in per conversation, and the bubble is tied to a notification. For a Matrix client this is a natural fit ("bubble this room / this widget"). No Play-policy friction (Messenger, Google Messages, Slack ship it).
  - **SYSTEM_ALERT_WINDOW (`TYPE_APPLICATION_OVERLAY`)** gives an arbitrary interactive floating window (Telegram's floating video player does this). It is a user-granted "Display over other apps" toggle in Settings, is z-ordered below system UI since Android 8, is used by Google's own docs as the thing you must *not* use for PiP ("Caution: Don't use a system alert window (SAW) for implementing a Picture-in-Picture experience"), and gets tightened every release (Android 12 untrusted-touch blocking of *other* apps beneath opaque overlays, Android 15 foreground-service exemption narrowed to *visible* overlays). It is not a Play "restricted permission" (Play only says "direct users to system settings for special permissions e.g. SYSTEM_ALERT_WINDOW"), but it is flagged in review and users distrust it. Workable but the least future-proof option.
- **Android 17 (stable June 2026) changes the picture materially:**
  - **App Bubbles:** "users can now transform any app into a floating bubble by long-pressing its icon on the launcher ... across phones, foldables, and tablets", with a **Bubble Bar** in the taskbar on large screens. No new API — the app just needs to behave in multi-window (`resizeableActivity`). A Marcade Android shell (or a multi-instance activity per widget) can be bubbled by the *user* with no notification plumbing. Developer-initiated bubbling still goes via the notification Bubbles API.
  - **Desktop Interactive PiP (iPiP):** "Apps can request to be moved to a 'pinned' windowing layer during desktop mode (default on external displays). These pinned windows remain interactive and always-on-top. Requires `USE_PINNED_WINDOWING_LAYER` and PiP permissions." This is the first *interactive* always-on-top PiP on Android, but only in **desktop mode** (external display / desktop windowing on tablets), not on the phone home screen. Exact API surface not located in the public reference yet **[unverified]**.
  - Chrome on Android is a normal app for both, so a **PWA in a Chrome window can be bubbled by the user on Android 17**, and Chrome could in principle map Document PiP onto iPiP on desktop mode — which lines up with the "Chrome Android Document PiP flag" reports **[secondary]**.
- **ChromeOS / Android desktop windowing:** ChromeOS runs desktop Chrome, so Document PiP works there (shipped "Desktop" = Win/Mac/Linux/ChromeOS, chromestatus). Android 16 desktop windowing (tablets + connected displays) gives freeform, multi-instance windows; a second Marcade activity/instance can sit beside another app but is not always-on-top until Android 17 iPiP.

**iOS / iPadOS**

- **Pure web / PWA: video-only, non-interactive.** Safari supports the standard PiP API for `<video>` (iOS 14+), plus `webkitSetPresentationMode`. WebKit has **no position** on Document PiP (issue #41 open since 2022, labelled annoyance / device-independence / portability / usability concerns). Home-screen web apps cannot even do video PiP (WebKit bug 303885, NEW, filed Dec 2025, reproduced on iOS 26 beta). Third-party engines in the EU (BrowserEngineKit) have not shipped as of mid-2025 and would not change system PiP anyway.
- **Native shell: there is no interactive floating surface on iOS at all.** `AVPictureInPictureController` is the only over-other-apps window. Apple's own guide: "The PiP window does not receive touch events when using AVPictureInPictureVideoCallViewController" / "You cannot add buttons or custom controls to the PiP window." The sample-buffer path (`AVSampleBufferDisplayLayer` fed with snapshots of a `UIView`/`WKWebView`, iOS 15+) shows *anything* but only exposes play/pause/skip via `AVPictureInPictureSampleBufferPlaybackDelegate`; a tap returns to the app. Review guidelines do not mention PiP explicitly (2.5.4 background modes is the hook); non-video PiP apps exist on the App Store ("Picture in Picture Notes", "Floating: Picture in Picture"), while agencies report rejections for "static UI / tickers / game HUDs" **[secondary, contradictory]** — treat as *risk*, not a ban. `UIWindow` overlays are app-internal only. Live Activities / interactive widgets (iOS 17+) allow only `Button`/`Toggle` via App Intents — a "control strip", not a widget surface.
- **iPadOS 26 windowing/Stage Manager:** apps have freely overlapping windows; a second `UIWindowScene` of the shell could be a small floating utility window "kept on top" in the user's layout, and it *is* interactive — but only inside the multi-window arrangement, not over a full-screen app, and the user does the arranging. Slide Over (the old always-on-top float) was removed in iPadOS 26.
- **Element X iOS** uses the *video-call* content source (`AVPictureInPictureController(contentSource: .init(activeVideoCallSourceView:contentViewController:))`) and literally re-parents the `WKWebView` into the `AVPictureInPictureVideoCallViewController` — so the *web page itself* is what is shown in PiP, but it is not touchable. That is the state of the art: display yes, interact no.

**Bottom line for Marcade:** on Android, target **Bubbles** (Android 11+, notification-driven) and rely on **Android 17 App Bubbles** for user-driven floating of the whole shell; use Activity PiP only for a non-interactive "mini view" (as Element does for calls). On iOS, the only honest options are non-interactive PiP (snapshot-to-video) with review risk, or in-app overlay. The pure web app can do video-PiP mirroring only, on Android Chrome and Safari; Document PiP on mobile is not available and WebKit is not moving.

---

## (b) Matrix

| Platform | Mechanism | Interactive? | User permission / opt-in | Store policy risk | Web-reachable (PWA)? | Notes |
|---|---|---|---|---|---|---|
| Android 8+ | Web `video.requestPictureInPicture()` (Chrome ≥105) | No (system PiP window; media-session actions only) | No (Chrome setting can block) | n/a | **Yes** | Video only; mirror widget via canvas→`<video>` hack. Firefox/Samsung: no JS API. |
| Android | Document PiP (web) | – | – | n/a | **No** (desktop-only; Android flag in dev **[secondary]**) | chromestatus: Android "Not supported". |
| Android 8+ | Activity PiP (`enterPictureInPictureMode`) with WebView | **No** (no input focus/touch; ≤3 RemoteActions; tap = system controls/expand) | No | None (intended for video; docs say PiP "is intended for activities that play full-screen video") | No (native shell) | Element X Android approach. |
| Android 12+ | Activity PiP `setAutoEnterEnabled`, `setSeamlessResizeEnabled` | No | No | None | No | Smoother enter/resize; "non-video content" explicitly tolerated in resize doc. |
| Android 11+ | **Bubbles** (`BubbleMetadata` on a conversation notification; activity `allowEmbedded` + `resizeableActivity`) | **Yes** (full Activity, touch, WebView OK) | User taps "bubble" on the notification (or allows all bubbles) | None | No (native shell) | Requires long-lived shortcut + `Person`; auto-expand only when app in foreground. |
| Android 17 | **App Bubbles** (user long-presses launcher icon; Bubble Bar on large screens) | **Yes** | User-initiated; no permission | None | **Yes, indirectly** (Chrome/PWA window can be bubbled) | No new API; app must support multi-window. |
| Android 17 desktop mode | **Desktop Interactive PiP (iPiP)** pinned windowing layer | **Yes**, always-on-top | Requires `USE_PINNED_WINDOWING_LAYER` + PiP | Unknown (new) | Not yet (Chrome could map Document PiP → iPiP **[unverified]**) | External displays / desktop windowing only. |
| Android 6+ | `SYSTEM_ALERT_WINDOW` / `TYPE_APPLICATION_OVERLAY` + WebView | **Yes** | User toggles "Display over other apps" in Settings | Medium: not a Play "restricted permission", but flagged in review; Google says don't use for PiP; tightened Android 12/15 | No | Telegram floating player does this. |
| Android 7+ / 16 | Split-screen / freeform desktop windowing (multi-instance, `FLAG_ACTIVITY_LAUNCH_ADJACENT`) | Yes | User arranges | None | Yes (Chrome window) | Not always-on-top (until 17 iPiP). |
| ChromeOS | Document PiP (desktop Chrome) | Yes | No (site permission for auto-PiP only) | n/a | **Yes** | Same as desktop Chrome. |
| iOS/iPadOS | Web video PiP (Safari 14+; `webkitSetPresentationMode`) | No | No | n/a | Yes in Safari; **broken in home-screen web apps** (WebKit 303885) | Video only. |
| iOS | Document PiP | – | – | – | **No** (WebKit: no position, concerns) | |
| iOS 15+ | `AVPictureInPictureController` + `AVSampleBufferDisplayLayer` (snapshot any view) | **No** (play/pause/skip only; tap returns to app) | No | **Medium** (non-video use reported rejected under design; yet such apps exist) | No | UIPiPDemo technique; fl_pip does this for Flutter. |
| iOS 15+ | `AVPictureInPictureVideoCallViewController` content source | **No** ("does not receive touch events") | No | Low for real calls; medium for non-call content | No | Element X iOS path (WKWebView re-parented into PiP VC). |
| iOS 17+ | Interactive widgets / Live Activities (App Intents `Button`/`Toggle`) | Buttons/toggles only | No | None | No | Not a surface for a web widget. |
| iPadOS 26 | Multiple `UIWindowScene`s in windowed mode / Stage Manager | Yes | User arranges | None | Safari windows too | Overlaps other app windows; not over full-screen apps; Slide Over gone. |
| iOS | `UIWindow` overlay | Yes | – | – | – | App-internal only; cannot draw over other apps. |

---

## (c) Detailed findings

### ANDROID — browser side

**Document PiP is desktop-only.** chromestatus entry "Document picture-in-picture" (feature 5755179560337408): Chrome status "Enabled by default (Milestone 116)"; shipped milestones Desktop 116, **Android: not supported, WebView: not supported, iOS: not supported**; explicit note that the feature is "Not enabled on Android; the platform's APIs don't easily support always-on-top windows with arbitrary interaction". Bug: https://crbug.com/1315351. Spec: https://wicg.github.io/document-picture-in-picture **[verified via https://chromestatus.com/api/v0/features/5755179560337408]**. The Chrome developer doc says the launch is "Complete (Desktop)", Chrome/Edge 116+, Firefox 151+, Safari no **[verified: https://developer.chrome.com/docs/web-platform/document-picture-in-picture]**.

**Plan for Android:** MSPowerUser ("Chrome for Android Prepares Picture-in-Picture Support for Documents", ~May 2026) and the search index state Google "added the Document PiP API to Chrome on Android behind a flag" (`chrome://flags/#document-picture-in-picture-api`) and that it is "in development … expected in Canary" **[secondary; page returned 403, could not read the cited commit]**. No blink-dev Intent for Android and no chromestatus change as of today. Treat as "in progress, unshipped". The plausible substrate is Android 17's pinned windowing layer (see below), which would make it desktop-mode only at first.

**Video PiP on Chrome Android.** Intent to Ship "Picture-in-Picture (Android)" — Chrome 105, `<video>` only, "Android WebView is still not supported" **[verified: https://groups.google.com/a/chromium.org/g/Blink-dev/c/jXkQiIVpxr8]**. W3C implementation-status: "Chrome 70 for Linux/macOS/Windows, 72 for Chrome OS, 105 for Android"; Firefox: "no JavaScript API exposure … defer" **[verified: https://github.com/w3c/picture-in-picture/blob/main/implementation-status.md]**. Chrome implements it with a dedicated Android PiP activity (`chrome/android/java/src/org/chromium/chrome/browser/media/PictureInPictureActivity.java`) i.e. it is Android system PiP — non-interactive by OS design. Since 2017 Chrome also auto-enters PiP when a fullscreen video's tab is backgrounded on Android O+ (`disablePictureInPicture` opts out) **[verified: https://developer.chrome.com/blog/watch-video-using-picture-in-picture/]**. In Oct 2025 Google began adding *browser-internal* auto-PiP for Chrome Android (mini-player when switching tabs; "operates entirely within Chrome and disappears when users leave the app") **[secondary: https://dataconomy.com/2025/10/16/google-is-bringing-auto-picture-in-picture-to-chrome-on-android/]**; PiunikaWeb reports further PiP polish in 2026 (mute button in PiP, toolbar changes) **[secondary]**.

**PWA / TWA / WebAPK:** these run in Chrome's process and inherit exactly the above: video PiP into Android system PiP, no Document PiP. The Media Session `enterpictureinpicture` action handler / auto-PiP for video-conferencing (`developer.chrome.com/blog/automatic-picture-in-picture`) is a desktop feature tied to tab switching **[verified]**. There is no "PWA enters Android PiP as an app" API beyond video.

**Firefox Android:** browser-level video PiP since Firefox 63 on Android O (bug 1349523 VERIFIED FIXED) **[verified]**; no JS PiP API (Mozilla "defer" on video PiP API; **positive** on Document PiP spec, with a "device independence" concern — https://github.com/mozilla/standards-positions/issues/670 **[verified]**), and Firefox desktop 151+ ships Document PiP but Android does not. **Samsung Internet:** caniuse lists the PiP API as not supported through v30; Samsung has a proprietary "Video Assistant" **[verified: https://caniuse.com/picture-in-picture]**. **Android WebView:** not supported (caniuse; blink-dev intent).

**ChromeOS / desktop mode on Android:** ChromeOS = desktop Chrome, so Document PiP is available (chromestatus "Desktop 116"; video PiP "Chrome 72 for Chrome OS") **[verified, inference for Document PiP]**. Android 16 desktop windowing on tablets/connected displays gives freeform windows, multi-instance (`PROPERTY_SUPPORTS_MULTI_INSTANCE_SYSTEM_UI`, Android 15+) and `FLAG_ACTIVITY_LAUNCH_ADJACENT` **[verified: https://developer.android.com/develop/adaptive-apps/guides/support-desktop-windowing ; https://android-developers.googleblog.com/2025/06/developer-preview-enhanced-android-desktop-experiences-connected-displays.html]** — no always-on-top there until Android 17.

### ANDROID — native-shell side

**Activity PiP is non-interactive (primary sources):**
- developer.android.com: "When an activity is in PiP mode, by default it doesn't get input focus. To receive input events while in PiP mode, use `MediaSession.setCallback()`." Android 12+ user interactions are limited to: single-tap → full-screen toggle/close/settings/custom actions; double-tap resize; stash to edge; pinch resize. Actions capped by `getMaxNumPictureInPictureActions()`. Also: "PiP is intended for activities that play full-screen video. When switching your activity into PiP mode, avoid showing anything except video content." and "**Caution:** Don't use a system alert window (SAW) for implementing a Picture-in-Picture experience. SAW is reserved for the framework's system-level user interactions." `setAutoEnterEnabled` (Android 12) and `setSeamlessResizeEnabled` ("smoother cross-fading animation when resizing **non-video content** in the PiP window") **[verified: https://developer.android.com/develop/ui/views/picture-in-picture]**.
- AOSP: "In PIP, the activity is in a paused, but rendering, state and doesn't directly receive touch input or window focus." "up to three app-provided actions". "Only a single task can be in PIP at a time." **[verified: https://source.android.com/docs/core/display/pip]**.
- Consequence: a WebView in a PiP activity renders (Element X proves it) but touches never reach it.

**Element X Android (local checkout, /var/home/t/projects/element/element-x-android) [local]:**
- Manifest: `ElementCallActivity` has `android:supportsPictureInPicture="true"`, `launchMode="singleTask"`, broad `configChanges` (`features/call/impl/src/main/AndroidManifest.xml:33-36`).
- `ElementCallActivity.kt`: listens to `onUserLeaveHint` → `PictureInPictureEvent.EnterPictureInPicture` (skipped while a permission prompt is up); `addOnPictureInPictureModeChangedListener` re-applies params and, if the activity leaves PiP while not STARTED, hangs up (`CallScreenEvent.Hangup`). `enterPipMode()` calls `enterPictureInPictureMode(getPictureInPictureParams())` only when RESUMED.
- `PictureInPicturePresenter.kt`: before entering PiP asks the web app `controls.canEnterPip()`; if false it hangs up instead of PiP-ing. `PictureInPictureParamsExt.kt` picks aspect 3:5 or 5:3 from the remote camera orientation (PR #6951).
- `WebViewPipController.kt`: JS bridge — `controls.enablePip()` / `controls.disablePip()` / `controls.canEnterPip()` and `controls.onPipMediaOrientationUpdate` → `androidPipBridge.setPipOrientation`. Element Call's docs: `enablePip()` "Puts the call interface into picture-in-picture mode" (compact layout) **[verified: https://github.com/element-hq/element-call/blob/livekit/docs/controls.md]**.
- `PipSupportProvider.kt`: PiP gated on API ≥26 and `FEATURE_PICTURE_IN_PICTURE`.
- Interactivity in PiP: **none** — the WebView shows Element Call's PiP layout; the only "actions" are system ones. No `RemoteAction`s are set in EX (legacy Element Android adds a hang-up `RemoteAction`).
- Element X Android does **not** use Bubbles (`grep BubbleMetadata` → nothing).

**Legacy Element Android** (`vector/src/main/java/im/vector/app/features/widgets/WidgetActivity.kt`): `onUserLeaveHint` → `enterPictureInPictureMode(params)` with a hang-up `RemoteAction`, but `WidgetKind.supportsPictureInPictureMode()` is `this == ELEMENT_CALL` (`WidgetViewState.kt:34-36`) — i.e. they deliberately restrict widget-PiP to Element Call **[verified via gh api]**.

**Bubbles (Android 11+)** — developer.android.com: expanded bubble is "an activity that you choose"; must be `android:allowEmbedded="true"` and `android:resizeableActivity="true"` (`documentLaunchMode="always"` automatic on 11+). Notification must meet *conversation* requirements: long-lived/sharing shortcut, `setShortcutId`, `addPerson`, `BubbleMetadata`. The expanded bubble is a normal foreground Activity that receives touch (Compose doc; Slack/Messenger/Google Messages ship WebView-free chat UIs, but nothing prevents a WebView). User control: users tap the bubble affordance on a notification, or allow all/selected bubbles in Settings; apps may `setAutoExpandBubble`/`setSuppressNotification` only for user-requested bubbles (best practice: when the app is in foreground). Bubble is destroyed when dismissed **[verified: https://developer.android.com/develop/ui/compose/notifications/bubbles and /develop/ui/views/notifications/bubbles]**. Messenger replaced Chat Heads (a SAW overlay) with Bubbles on Android 11 (and toggled back server-side at times) **[secondary: XDA/PhoneArena]**. For Marcade: a "bubble this widget" action = post a conversation-style notification for the room with a bubble intent to a `WidgetBubbleActivity` hosting the WebView.

**Android 17 (stable 16 Jun 2026) [verified: https://developer.android.com/blog/posts/android-17-is-here ; https://developer.android.com/about/versions/17/release-notes]:**
- App Bubbles: "users can now transform any app into a floating bubble by long-pressing its icon on the launcher. This feature is available across phones, foldables, and tablets" + "Bubble Bar" in the taskbar on large screens. Release notes (Beta 2): "Users can now bubble any app by long-pressing launcher icons … Apps should follow multi-window guidelines"; (Beta 3): "The windowing mode feature introduced in Beta 2 is now fully enabled." The Compose Bubbles doc now says: "As of Android 17, bubbles has been formalized as a proper windowing mode, like split screen. This allows users to add any app to the bubble UI along with notification bubbles." A dev.to write-up says the implementation reparents the task via `TaskView` onto a virtual display; apps must use the Activity context and handle `WindowMetrics`/config changes **[secondary]**.
- Desktop Interactive PiP: "Apps can request to be moved to a 'pinned' windowing layer during desktop mode (default on external displays). These pinned windows remain interactive and always-on-top. Requires `USE_PINNED_WINDOWING_LAYER` and PiP permissions." Blog: "Unlike traditional PiP windows which are read-only, these pinned windows remain fully interactive while staying always-on-top of other application windows." The concrete method (e.g. on `PictureInPictureParams.Builder`) and the permission's protection level could not be read (reference pages truncated/404) **[unverified]**.

**SYSTEM_ALERT_WINDOW / `TYPE_APPLICATION_OVERLAY`:** user must grant "Display over other apps" (`Settings.canDrawOverlays`, `ACTION_MANAGE_OVERLAY_PERMISSION`). Android 8 introduced `TYPE_APPLICATION_OVERLAY` (below status bar/system UI). Android 12: "prevents apps from consuming touch events where an overlay obscures the app in an unsafe way" — touches *through* SAW overlays with opacity ≥ 0.8 are blocked for the app underneath; the overlay itself remains touchable; apps can call `Window.setHideOverlayWindows(true)` to hide all SAW overlays over themselves (banking apps do) **[verified: https://developer.android.com/about/versions/12/behavior-changes-all ; https://developer.android.com/privacy-and-security/risks/tapjacking]**. Android 15: SAW-based exemption for starting foreground services from background now requires a *visible* `TYPE_APPLICATION_OVERLAY` **[verified: https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start]**. Play policy: SAW is not in the "restricted permissions" list; the policy only says "Direct users to the system settings page for approval of special permissions (for example, SYSTEM_ALERT_WINDOW)" **[verified: https://support.google.com/googleplay/android-developer/answer/16558241]**; no 2025/2026 policy announcement restricts it. Practical downsides: apps can hide it, some OEMs/Go devices restrict it, and Google's own PiP doc tells you not to use it for PiP. **Telegram Android** (`TMessagesProj/.../Components/PipVideoOverlay.java`) is the reference implementation: `WindowManager` + `TYPE_APPLICATION_OVERLAY`, `FLAG_NOT_FOCUSABLE`, permission check via `PipUtils.checkPermissions`, full drag/pinch/tap/double-tap/long-press handling **[verified via raw GitHub]**.

**Other apps:** Signal Android calls use Activity PiP (`WebRtcCallActivity.kt: enterPictureInPictureMode(pipBuilderParams.build())`) **[verified via gh search]**. Jitsi Meet Android SDK: `PictureInPictureModule.java` → `enterPictureInPictureMode(PictureInPictureParams)` 1:1, API ≥26, disabled on low-RAM devices **[verified]**; Jitsi iOS SDK `PiPViewCoordinator.swift` is an *in-app* draggable 150×150 view, not system PiP **[verified]**. WhatsApp/Google Meet/Discord mobile use system PiP for calls/streams **[secondary]**.

**Cross-platform shells:** Capacitor: no dedicated PiP plugin; `@capgo/capacitor-video-player` exposes Android video PiP **[secondary]**. React Native: `@jaydhimar/react-native-pip` (iOS+Android), `react-native-picture-in-picture`, `rn-android-pip`, VideoSDK `react-native-pip-android`; an open RN discussions issue (Dec 2025, no answers) asks how to PiP a WebView/Jitsi on iOS — the iOS libs are video/AVKit only **[verified: https://github.com/react-native-community/discussions-and-proposals/issues/970]**. Flutter: `simple_pip_mode` (Android only, Activity PiP); `fl_pip` (Android + iOS "any Flutter view", iOS needs Background Modes audio+PiP, README warns the Flutter UI freezes/black-screens in background on iOS with "no good solution") **[verified README]**. None of these gives interactivity beyond what the OS gives (i.e. none on iOS, Bubbles/SAW not wrapped). Kotlin Multiplatform: no relevant abstraction found **[unverified]**.

### iOS / iPadOS — browser side

- Safari: PiP API for `<video>` — caniuse: iOS Safari 9–13.7 partial (`webkitSetPresentationMode`), 14+ full (`requestPictureInPicture`) **[verified: https://caniuse.com/picture-in-picture]**. Apple doc "Adding Picture in Picture to your Safari media controls" (`webkitSupportsPresentationMode`, `webkitpresentationmodechanged`).
- Document PiP: WebKit standards-positions #41 — opened 2022-07-28, still "Needs position", labels: annoyance, device independence, portability, usability; assignees hober/jernoble **[verified: https://github.com/WebKit/standards-positions/issues/41]**. Also WebKit #707 (Automatic PiP) exists.
- Home-screen web apps: WebKit bug 303885 "[iOS/iPadOS] requestPictureInPicture() does not work in Home Screen Web Apps (PWA)" — NEW, reported 2025-12-09, `webkitSupportsPresentationMode('picture-in-picture')` returns false in standalone mode while `document.pictureInPictureEnabled` is true; tracked as rdar://121964774 **[verified: https://bugs.webkit.org/show_bug.cgi?id=303885]**.
- Chrome/Firefox on iOS: WKWebView-based; in the EU, BrowserEngineKit (iOS 17.4) exists but "no browser vendor has successfully ported a competing engine to iOS" 15 months in (OWA, 2025-07-14); Google/Mozilla ports exist as prototypes **[verified: https://open-web-advocacy.org/blog/apples-browser-engine-ban-persists-even-under-the-dma/]**. Even a Blink build would be confined to AVKit PiP for over-other-apps display.
- iOS 26: no PiP API changes found (Wikipedia iOS 26 has no PiP entry; the "PiP for games" snippet could not be sourced) **[unverified]**.

### iOS / iPadOS — native-shell side

- `AVPictureInPictureController` content sources (iOS 15+): `AVPlayerLayer`, `AVSampleBufferDisplayLayer` + `AVPictureInPictureSampleBufferPlaybackDelegate`, and `activeVideoCallSourceView` + `AVPictureInPictureVideoCallViewController` ("A view controller that presents content from a video call in Picture in Picture", iOS 15+) **[verified: Apple docs JSON]**.
- Apple, "Adopting Picture in Picture for video calls": "**No touch events:** The PiP window does not receive touch events when using `AVPictureInPictureVideoCallViewController`" / "**Cannot customize UI:** You cannot add buttons or custom controls to the PiP window"; source view is used for the enter animation and restore target; camera in PiP needs `isMultitaskingCameraAccessEnabled` (iOS 16) or the multitasking-camera entitlement **[verified: https://developer.apple.com/documentation/avkit/adopting-picture-in-picture-for-video-calls]**.
- Sample-buffer delegate: required `setPlaying`, `timeRangeForPlayback`, `isPlaybackPaused`, `didTransitionToRenderSize`, `skipByInterval` — i.e. the PiP chrome is play/pause/skip only **[verified: https://developer.apple.com/documentation/avkit/avpictureinpicturesamplebufferplaybackdelegate]**.
- "Any UIView in PiP" technique: UIPiPDemo — "UIView is converted to UIImage, then to CMSampleBuffer, and then to AVSampleBufferDisplayLayer by enqueue", ~0.3 s refresh, "drawing cost will be quite large", real device only, iOS 15+ **[verified: https://github.com/uakihir0/UIPiPDemo]**. Non-interactive by construction.
- App Store review: the guidelines contain no PiP-specific clause; relevant text is 2.5.4 "Multitasking apps may only use background services for their intended purposes: VoIP, audio playback, location, task completion, local notifications, etc." **[verified: https://developer.apple.com/app-store/review/guidelines/]**. Agency guides (Fora Soft 2026) claim "floating widgets, ticker tapes, note-taking overlays and games shown in PiP are rejected" under Design/2.5.1 **[secondary, no primary rejection record found]**; a developer thread on the Apple forums (App Review + AVKit tags) asks whether a user-started "Float Note" PiP would pass and notes "similar to some existing note/PiP apps already on the Store" — no Apple answer captured **[secondary; thread URL not captured]**. Counter-evidence: "Picture in Picture Notes – PiP" (App Store id1618652473) and "Floating: Picture in Picture" (id1508833245) are live. Net: feasible, review outcome inconsistent; a visibly video-like, user-initiated, stoppable use is safest.
- Element X iOS (local, /var/home/t/projects/element/element-x-ios) **[local]**: `ElementX/Sources/Screens/CallScreen/View/CallScreen.swift` — `WKWebViewConfiguration.allowsPictureInPictureMediaPlayback = true`; creates `AVPictureInPictureVideoCallViewController` (preferredContentSize 1920×1080) and `AVPictureInPictureController(contentSource: .init(activeVideoCallSourceView: webViewWrapper, contentViewController: pictureInPictureViewController))`; on `pictureInPictureControllerWillStartPictureInPicture` it **moves the `WKWebView` into the PiP view controller** (`pictureInPictureViewController.view.addMatchedSubview(webView)`) and calls `controls.enablePip()`; on stop it moves it back and calls `controls.disablePip()`; `requestPictureInPicture()` checks `isPictureInPicturePossible` and `controls.canEnterPip()`; `didStart` re-checks and ends the call if the page doesn't support PiP. `UserSessionFlowCoordinator.swift:419-466` starts PiP when the call overlay is hidden and minimises the overlay. `target.yml` declares `UIBackgroundModes: [audio, …]`. So: not the WebKit `<video>` PiP and not a sample-buffer snapshot — the live WKWebView is hosted inside the video-call PiP VC (PRs #3190 "Use native video call picture in picture!", #3204). Non-interactive per Apple's doc above.
- Other iOS surfaces: `UIWindow` overlays are per-app only (no cross-app drawing on iOS). Live Activities/Dynamic Island and interactive widgets: only `Button`/`Toggle` driven by `AppIntent`/`LiveActivityIntent` (iOS 17+) **[verified: https://developer.apple.com/documentation/widgetkit/adding-interactivity-to-widgets-and-live-activities]**. iPadOS 26: Slide Over and Split View removed; "Windowed Apps" (freeform, overlapping) and Stage Manager; users can drag a slim utility window that "stays on top" of the primary app in the arrangement **[secondary: https://www.macobserver.com/news/ipados-26-slide-over/ ; Apple support 105075]** — a second `UIWindowScene` of the shell qualifies, interactive, but not over full-screen apps.

### Other iOS apps with "floating" interactive content

None found outside the owning app. FaceTime/Apple use the same AVKit PiP (non-interactive). Jitsi iOS's "PiP" is in-app. Telegram iOS uses AVKit PiP for video (non-interactive). The App Store "floating notes/PiP" apps are AVSampleBufferDisplayLayer renders (display-only) **[secondary]**.

---

## (d) Open questions

1. **Android 17 iPiP API**: exact method to request the pinned layer and the `USE_PINNED_WINDOWING_LAYER` protection level (normal vs. signature/appop) — reference pages could not be read. Determines whether a third-party shell can use it.
2. **Chrome Android Document PiP**: is the in-development flag backed by Android 17 iPiP (desktop mode only) or by Bubbles/overlay? Watch chromestatus 5755179560337408 and crbug 1315351.
3. **App Bubbles + PWA**: does a Chrome/WebAPK window bubbled on Android 17 keep the web app foreground-alive (JS timers, WebRTC)? Untested.
4. **Bubbles with WebView**: any restrictions on `WebView` in `allowEmbedded` activities (e.g. camera/mic permission prompts, file pickers) — needs a spike.
5. **iOS review**: no primary rejection record for sample-buffer PiP of non-video UI; risk remains anecdotal. A user-initiated "mirror this widget" PiP could be argued as video (it *is* video frames), but interaction is impossible regardless.
6. **iPadOS 26 secondary scene**: whether a small `UIWindowScene` can be programmatically requested with a preferred small size and whether it stays above the primary window without user action.
7. **Element Call `controls.enablePip()` layout contract**: whether Marcade widgets could adopt the same `controls` convention so the shell can ask a widget for a compact PiP layout (Element X does this per-page via `evaluateJavascript`).

---

## (e) Sources

Chrome / web
- https://chromestatus.com/feature/5755179560337408 (JSON: https://chromestatus.com/api/v0/features/5755179560337408)
- https://crbug.com/1315351 (Document PiP tracking bug, from chromestatus)
- https://developer.chrome.com/docs/web-platform/document-picture-in-picture
- https://groups.google.com/a/chromium.org/g/Blink-dev/c/jXkQiIVpxr8 (Intent to ship PiP Android, Chrome 105)
- https://github.com/w3c/picture-in-picture/blob/main/implementation-status.md
- https://developer.chrome.com/blog/watch-video-using-picture-in-picture/
- https://developer.chrome.com/blog/automatic-picture-in-picture (desktop auto-PiP for video conferencing)
- https://caniuse.com/picture-in-picture
- https://mspoweruser.com/chrome-for-android-prepares-picture-in-picture-support-for-documents/ [secondary, 403]
- https://dataconomy.com/2025/10/16/google-is-bringing-auto-picture-in-picture-to-chrome-on-android/ [secondary]
- https://www.androidpolice.com/google-chrome-picture-in-picture-mode-advanced-features/ [secondary, 2023]
- https://github.com/mozilla/standards-positions/issues/670
- https://bugzilla.mozilla.org/show_bug.cgi?id=1349523
- https://github.com/WebKit/standards-positions/issues/41
- https://bugs.webkit.org/show_bug.cgi?id=303885
- https://open-web-advocacy.org/blog/apples-browser-engine-ban-persists-even-under-the-dma/

Android platform
- https://developer.android.com/develop/ui/views/picture-in-picture
- https://source.android.com/docs/core/display/pip
- https://developer.android.com/develop/ui/compose/notifications/bubbles
- https://developer.android.com/develop/ui/views/notifications/bubbles
- https://developer.android.com/blog/posts/android-17-is-here (2026-06-16)
- https://developer.android.com/about/versions/17/release-notes
- https://developer.android.com/develop/adaptive-apps/guides/support-desktop-windowing
- https://android-developers.googleblog.com/2025/06/developer-preview-enhanced-android-desktop-experiences-connected-displays.html
- https://developer.android.com/about/versions/12/behavior-changes-all (untrusted touch events)
- https://developer.android.com/privacy-and-security/risks/tapjacking
- https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start (Android 15 SAW change)
- https://support.google.com/googleplay/android-developer/answer/16558241 (Play: permissions accessing sensitive info)
- https://dev.to/tkuenneth/bubble-up-android-17s-new-multitasking-feature-explained-l58 [secondary]
- https://www.androidauthority.com/android-16-bubble-anything-3489112/ [secondary]
- https://www.xda-developers.com/facebook-messenger-android-11-bubbles-testing/ [secondary]

Apple platform
- https://developer.apple.com/documentation/avkit/avpictureinpicturevideocallviewcontroller
- https://developer.apple.com/documentation/avkit/adopting-picture-in-picture-for-video-calls
- https://developer.apple.com/documentation/avkit/avpictureinpicturesamplebufferplaybackdelegate
- https://developer.apple.com/documentation/avkit/avpictureinpicturecontroller/contentsource
- https://developer.apple.com/documentation/widgetkit/adding-interactivity-to-widgets-and-live-activities
- https://developer.apple.com/app-store/review/guidelines/
- https://developer.apple.com/documentation/webkitjs/adding_picture_in_picture_to_your_safari_media_controls
- https://github.com/uakihir0/UIPiPDemo
- https://www.forasoft.com/blog/article/picture-in-picture-mode-on-ios-implementation-and-peculiarities-1662 [secondary]
- https://apps.apple.com/us/app/picture-in-picture-notes-pip/id1618652473 ; https://apps.apple.com/us/app/floating-picture-in-picture/id1508833245 (existence of non-video PiP apps)
- https://www.macobserver.com/news/ipados-26-slide-over/ [secondary] ; https://support.apple.com/en-us/105075

Apps / SDKs
- Element X Android (local): features/call/impl/src/main/AndroidManifest.xml; .../ui/ElementCallActivity.kt; .../pip/PictureInPicturePresenter.kt; .../pip/PipSupportProvider.kt; .../utils/WebViewPipController.kt; libraries/androidutils/.../media/PictureInPictureParamsExt.kt; CHANGES.md (PRs #3159, #3199, #3334, #3345, #4861, #6951, #7515)
- Element X iOS (local): ElementX/Sources/Screens/CallScreen/View/CallScreen.swift; ElementX/Sources/FlowCoordinators/UserSessionFlowCoordinator.swift; ElementX/Sources/Screens/CallScreen/CallScreenViewModel.swift; ElementX/SupportingFiles/target.yml; CHANGES.md (PRs #3174, #3190, #3204)
- Element Call controls: https://github.com/element-hq/element-call/blob/livekit/docs/controls.md
- Element Android: https://github.com/element-hq/element-android/blob/develop/vector/src/main/java/im/vector/app/features/widgets/WidgetActivity.kt ; .../WidgetViewState.kt
- Signal Android: app/src/main/java/org/thoughtcrime/securesms/components/webrtc/v2/WebRtcCallActivity.kt
- Telegram Android: https://github.com/DrKLO/Telegram/blob/master/TMessagesProj/src/main/java/org/telegram/ui/Components/PipVideoOverlay.java
- Jitsi: https://github.com/jitsi/jitsi-meet/blob/master/android/sdk/src/main/java/org/jitsi/meet/sdk/PictureInPictureModule.java ; https://github.com/jitsi/jitsi-meet/blob/master/ios/sdk/src/picture-in-picture/PiPViewCoordinator.swift
- https://github.com/react-native-community/discussions-and-proposals/issues/970
- https://www.npmjs.com/package/@jaydhimar/react-native-pip ; https://github.com/iamshadmirza/react-native-picture-in-picture ; https://github.com/shaun-chiang/rn-android-pip
- https://pub.dev/packages/simple_pip_mode ; https://github.com/Wayaer/fl_pip
- https://www.npmjs.com/package/@capgo/capacitor-video-player
