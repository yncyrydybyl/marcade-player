# 06 — Chromium source reading: Document PiP, video PiP, always-on-top, iframes

Source: depth-1 clone of Chromium `main` at `/var/home/t/projects/browser-src/chromium`,
HEAD `379c68974dd673b925d96a5eb3c0c9492db8d6a9`, committed **Sat Sep 26 2026 02:18 -0700**
("Roll Boca App ..."). All `path:line` references are relative to that root and refer to
this HEAD (no per-file history is available in a depth-1 clone). "Verified" = read in the
source; "Inference" = my conclusion from the code.

---

## (a) Executive summary

**What Chromium allows for an interactive widget iframe in Document PiP**

- `documentPictureInPicture.requestWindow()` opens a real, second top-level
  `WebContents` in a dedicated `TYPE_PICTURE_IN_PICTURE` browser window. The PiP
  document is an `about:blank` that **inherits the opener's origin** (aliased
  `SecurityOrigin`) and base URL, has `window.opener`, and is a fully interactive page:
  normal mouse/keyboard/IME, focusable, activatable. The window is created with
  `z_order = kFloatingWindow` and `visible_on_all_workspaces = true`
  (`chrome/browser/ui/views/frame/browser_widget.cc:146-147`).
- The PiP document **may contain `<iframe>`s, including cross-origin ones**. No code
  path forbids sub-frames. The navigation guards only watch the PiP *main frame*
  (`IsInPrimaryMainFrame()` / `IsInOutermostMainFrame()`), sub-frame navigations are
  explicitly not throttled
  (`content/browser/picture_in_picture/document_picture_in_picture_window_controller_impl.cc:253-256`,
  `content/browser/picture_in_picture/document_picture_in_picture_navigation_throttle.cc:22`).
- **An existing iframe cannot be moved into the PiP window without a reload.**
  Cross-document `Node.moveBefore()` throws `HierarchyRequestError`
  (`third_party/blink/renderer/core/dom/node.cc:747-771`), and the `adoptNode`/`appendChild`
  path detaches the content frame on removal (`ChildFrameDisconnector`,
  `container_node.cc:880-884`) and starts a fresh load on insertion
  (`html_frame_element_base.cc:200-212`). Marcade must **create a new `<iframe>` inside
  the PiP document** (a new widget session; the widget's postMessage handshake restarts).
- Gating: secure context, top-level frame only (renderer + browser-side check), not from
  a PiP window, transient user activation (consumed), one PiP window per opener, opener
  URL must be https/localhost/file/chrome/extension/isolated-app. Fullscreen inside
  PiP is refused; `beforeunload` is ignored; `moveTo/moveBy` are no-ops;
  `resizeTo/resizeBy` need a fresh user activation; `getDisplayMedia` from inside the PiP
  page is allowed (flag on by default) but the PiP window itself is never offered as a
  capture target.
- Size: site-requested inner size is clamped to **25 % of the display area**;
  user resize up to **80 % of display size**; minimum inner size **240×52** (desktop),
  **220×220** (Android). Default size with no request: work area / 5 (square, 1:1).
- Lifetime: closes when the opener tab's primary page changes (any cross-document
  navigation of the opener), when the opener `WebContents` is destroyed, when the PiP
  main frame navigates cross-document, or when a second PiP is opened. Backgrounding
  the opener tab does **not** close it; the opener is exempted from render-throttling
  (`SetMayThrottleIfUndrawnFrames(false)`) while the PiP window exists.
- Permissions policy: the PiP document is a top-level document and gets a **fresh default
  permissions policy** (parent policy = nullptr; the opener's `Permissions-Policy` header is
  *not* inherited). Because its origin is the opener's origin, `camera`/`microphone` (default
  allowlist `self`) are available to the PiP document itself, and an iframe created in it
  delegates via the ordinary `allow=` attribute.

**Always-on-top per OS (verified in the source)**

| OS | Mechanism | Status |
|---|---|---|
| Windows | `SetWindowPos(HWND_TOPMOST)` — every non-`kNormal` level collapses to topmost (`ui/views/widget/desktop_aura/desktop_window_tree_host_win.cc:581-587`, `ui/views/win/hwnd_message_handler.cc:909-912`) | Works |
| macOS | `NSWindow.level = kCGFloatingWindowLevel` via remote_cocoa (`ui/views/widget/native_widget_mac.mm:96-104`, `:825-831`); also moved to active fullscreen space (`picture_in_picture_browser_frame_view.cc:882-886`) | Works |
| Linux/X11 | `_NET_WM_STATE_ABOVE` + `_NET_WM_DESKTOP = -1` (all workspaces) (`ui/ozone/platform/x11/x11_window.cc:983-992`, `:1249-1263`) | Works (WM-dependent) |
| Linux/Wayland | **No-op.** `WaylandToplevelWindow::SetZOrderLevel` just stores the value: "TODO(crbug.com/374244479): Linux/Wayland doesn't support zorder level" (`ui/ozone/platform/wayland/host/wayland_toplevel_window.cc:402-406`); `SetVisibleOnAllWorkspaces` is also an empty TODO (`:883-885`). No `xdg-toplevel-tag`, `gtk_shell` keep-above, or KDE keep-above usage exists; the only per-window identity sent is `xdg_toplevel.set_app_id` = the generic `wm_class` (`browser_native_widget_aura_linux.cc:73-74`). The compositor cannot distinguish a PiP window from any other Chrome window. | **Not implemented** |
| ChromeOS | Inherits `kFloatingWindow` through Ash's window manager (not read in depth here) | Works (inference) |
| Android | New (2026) `DocumentPictureInPictureActivity` uses `AppTask.requestWindowingLayer(WINDOWING_LAYER_PINNED)` and requires **SDK 37 (Android 17 "Cinnamon Bun")**; enabled by default only on desktop-Android form factor, behind `#enable-android-document-picture-in-picture` elsewhere; disabled on WebView | In progress |

---

## (b) Constants and flags

| Item | Value | Where |
|---|---|---|
| Document PiP min inner size (desktop) | `gfx::Size(240, 52)` | `chrome/browser/picture_in_picture/picture_in_picture_window_manager.cc:58` |
| Document PiP min inner size (Android) | `gfx::Size(220, 220)` | same file `:60` |
| Max window size (user resize) | `kMaxWindowSizeRatio = 0.8` × display size (both dims) | `:65`, `:578-581` |
| Max site-requested area | `kMaxSiteRequestedWindowSizeRatio = 0.25` × display area (px²), aspect preserved | `:71`, `:92-95`, `:311-408` |
| Default size (no width/height) | `work_area.width()/5 × work_area.height()/5`, forced to `kInitialAspectRatio = 1.0` | `:53`, `:474-483` |
| Default placement | bottom-right of work area, 2 % margin; **skipped on Wayland** (`supports_global_screen_coordinates == false`) | `:486-513` |
| Bounds cache | previous bounds re-used unless `preferInitialWindowPlacement` | `:432-452` |
| Top bar height | `kTopControlsHeight = 34` | `chrome/browser/ui/views/frame/picture_in_picture_browser_frame_view.cc:85` |
| Resize border / corner | `kResizeBorder = 10`, `kResizeAreaCornerSize = 16` | `:89-90` |
| Frame view min/max | min = `GetMinimumInnerWindowSize() + non-client`, max = `GetMaximumWindowSize(display)` | `:500-516` |
| Widget z-order / workspaces | `params.z_order = kFloatingWindow; params.visible_on_all_workspaces = true;` | `chrome/browser/ui/views/frame/browser_widget.cc:146-147` |
| Video PiP min size | `kMinWindowSize(284, 160)` | `chrome/browser/ui/views/overlay/video_overlay_window_views.cc:109` |
| Video PiP max size | `work_area × 0.8` | `:970-971` |
| Video PiP widget | `z_order = kFloatingWindow; visible_on_all_workspaces = true; remove_standard_frame = true; layer_type = LAYER_NOT_DRAWN` | `:341-345` |
| Blink runtime flag `DocumentPictureInPictureAPI` | `status: {"Android": "", "default": "stable"}` | `third_party/blink/renderer/platform/runtime_enabled_features.json5:2527-2532` |
| `DocumentPictureInPicturePreferInitialPlacement` | same (`stable`, off on Android) | `:2536-2541` |
| `DocumentPictureInPictureUserActivation` | same | `:2545-2550` |
| `WindowOpenAlwaysOnTop` (`window.open(..., "alwaysontop")`, `window.alwaysOnTop`) | `status: "test"` — **not shipped** | `:7512-7514` |
| `media::kDocumentPictureInPictureNavigation` | DISABLED ("should be disabled except for testing") | `media/base/media_switches.cc:542-543` |
| `media::kDocumentPictureInPictureReparenting` | ENABLED on Android only | `:545-550` |
| `media::kDocumentPictureInPictureCapture` | ENABLED (PiP page may call getDisplayMedia) | `:537-539` |
| `media::kDocumentPictureInPictureAnimateResize` | DISABLED | `:533-534` |
| `media::kAutoPictureInPictureOnWindowOccluded` | DISABLED | `:380-381` |
| `media::kAutoPictureInPictureAndroid` | DISABLED (forced on for desktop Android) | `:1295`, `chrome/browser/chrome_browser_field_trials.cc:195` |
| `features::kDocumentPipStandaloneWindow` | DISABLED — new Browser-less host | `chrome/common/chrome_features.cc:217-219` |
| Android flag | `#enable-android-document-picture-in-picture` → `blink::features::kDocumentPictureInPictureAPI`, `kOsAndroid` | `chrome/browser/about_flags.cc:11502-11505` |
| Android desktop override | `feature_overrides.EnableFeature(blink::features::kDocumentPictureInPictureAPI)` inside `#if BUILDFLAG(IS_DESKTOP_ANDROID)` | `chrome/browser/chrome_browser_field_trials.cc:130-131`, `:213-216` |
| WebView | explicitly disabled | `android_webview/browser/aw_field_trials.cc:323-325` |
| Android min SDK for pinned layer | `Build.VERSION_CODES.CINNAMON_BUN` (37) | `chrome/android/java/src/org/chromium/chrome/browser/media/DocumentPictureInPictureActivity.java:281-285` |

---

## (c) Detailed findings

### 1. API surface and gating

**IDL** (`third_party/blink/renderer/modules/document_picture_in_picture/`):

- `document_picture_in_picture_options.idl:7-12`:
  ```
  [EnforceRange] unsigned long long width = 0;
  [EnforceRange] unsigned long long height = 0;
  boolean disallowReturnToOpener = false;
  [RuntimeEnabled=DocumentPictureInPicturePreferInitialPlacement] boolean preferInitialWindowPlacement = false;
  ```
  Nothing newer than `preferInitialWindowPlacement` exists (verified — file has only these four).
- `document_picture_in_picture.idl:19-28`: `[Exposed=Window, SecureContext, RuntimeEnabled=DocumentPictureInPictureAPI]`,
  `requestWindow(optional DocumentPictureInPictureOptions)`, `readonly attribute Window window`, `onenter`.

**Renderer-side checks** (`document_picture_in_picture.cc:46-90`):
- `:57-63` — `!IsOutermostMainFrame()` → `NotAllowedError "Opening a PiP window is only allowed from a top-level browsing context"`. So **an iframe (e.g. a Marcade widget) can never call `requestWindow` itself**; only the Marcade top-level page can.
- `:65-70` — calling from inside a PiP window → `NotAllowedError`.
- `picture_in_picture_controller_impl.cc:429-436` — needs *either* transient user activation *or* a scoped PiP request token (granted by the MediaSession `enterpictureinpicture` action, see §4); rejects `"Document PiP requires user activation"`. The activation is later consumed in `RenderFrameImpl::CreateNewWindow` like any popup (`content/renderer/render_frame_impl.cc:7122-7123`, comment `:419-422`).
- `:445-454` — width and height must both be given or neither (`RangeError`).
- `:456-457` → `LocalDOMWindow::openPictureInPictureWindow` (`local_dom_window.cc:2605-2657`): creates a `_blank` window with `SetPictureInPictureWindowOptions`, navigates it to the empty URL, marks it `SetIsPictureInPictureWindow()` (`:2641`), copies compat mode and **autoplay flags** from the opener (`:2643-2654`).
- `:477` — `pip_document->SetBaseURLOverride(opener.document()->BaseURL())` (relative URLs resolve as in the opener).
- `:479` — `SetMayThrottleIfUndrawnFrames(false)`: the opener's widget is exempt from undrawn-frame throttling while PiP exists; restored on PiP destruction (`:546-552`).
- `create_window.cc:318-321` — PiP options force `kNavigationPolicyPictureInPicture` (bypasses popup-feature parsing; no `probe::WindowOpen`).
- `create_window.cc:388-389` — `frame->SetOpener(&opener_frame)` unless `noopener`; PiP has no `noopener` path → **`window.opener` is set** (verified for the generic path; inference that PiP takes it).

**Browser-side checks**:
- `content/browser/renderer_host/render_frame_host_impl.cc:10606-10612` — `NEW_PICTURE_IN_PICTURE && !IsOutermostMainFrame()` → `ReportBadMessage("Only top-most frames can open picture-in-picture windows.")`.
- `content/browser/web_contents/web_contents_impl.cc:5704-5711` — blocked if `delegate_->IsDocumentPictureInPictureBlockedBySystem()` (Android in-app fullscreen).
- `chrome/browser/ui/navigator/browser_navigator.cc:699-707` — opener URL must pass `PictureInPictureWindowManager::IsSupportedForDocumentPictureInPicture` (`picture_in_picture_window_manager.cc:596-616`): `chrome-extension:`, `isolated-app:` (desktop only), **`https:`, `file:`, localhost, `chrome:`**. Plain `http://` origins cannot open Document PiP.
- `browser_navigator.cc:732-741` — "Picture in picture windows may not be opened by other picture in picture windows, or without an opener."
- One window per opener: `PictureInPictureWindowManager::EnterDocumentPictureInPicture` closes any existing controller first (`picture_in_picture_window_manager.cc:167-192`, and `:143-150`). The manager is a process-wide singleton, so **there is one PiP window per Chrome profile session, not per tab** (verified: `GetInstance()` singleton `:139`).

**Origin / opener / permissions policy of the PiP document**
- The PiP window's initial document is `about:blank` (`render_frame_impl.cc:7108-7112` maps empty URL to `about:blank`). `DocumentLoader` computes `owner_document` from `CalculateOwnerFrame()` for URLs that inherit origin (`document_loader.cc:3041-3049`) and **aliases the opener's mutable `SecurityOrigin`** (`document_loader.cc:2473-2490`). So the PiP document is same-origin with the opener (and `document.domain` changes alias).
- Permissions policy: `security_context_init.cc:285-297` — for a frame with no `Tree().Parent()`, `parent_permissions_policy = nullptr`; the policy is `CreateFromParentPolicy(nullptr, header(none for about:blank), container_policy, origin)`. **The opener's `Permissions-Policy` header is not inherited**; the PiP doc gets defaults for its (opener's) origin. An `<iframe allow="camera; microphone">` created in the PiP document delegates normally from that default policy.
- PiP's `picture-in-picture` permissions-policy feature is checked for *video* PiP in `picture_in_picture_controller_impl.cc:91-98`; Document PiP itself does not consult that feature (verified: `CreateDocumentPictureInPictureWindow` has no `IsFeatureEnabled` call).

**Restrictions inside the PiP window (Blink)** — all keyed on `LocalDOMWindow::IsPictureInPictureWindow()` (`local_dom_window.cc:2817-2823`):
- `moveBy`/`moveTo` are silent no-ops (`local_dom_window.cc:2108-2110`, `:2133-2135`).
- `resizeBy`/`resizeTo` require and consume transient user activation, else `NotAllowedError "resizeBy() requires user activation in document picture-in-picture"` (`:2160-2166`, `:2192-2198`).
- `beforeunload` is never dispatched in a PiP window (`document.cc:4589-4593`).
- Fullscreen is not supported: `fullscreen.cc:353-360` returns false when the local frame root is a PiP window (TODO crbug.com/1402928). This also covers **an iframe requesting fullscreen from inside the PiP window** (it checks `LocalFrameRoot()`).
- Video PiP from a Document PiP window → `Status::kDocumentPip` (`picture_in_picture_controller_impl.cc:74-80`).
- Nested Document PiP disallowed (see above).
- `display-mode` media query evaluates to `picture-in-picture` (`chrome/browser/ui/browser_web_contents_delegate/browser_web_contents_delegate.cc:1230-1233`).
- `<video>` elements moved between opener and PiP document keep their player without re-loading when same-origin and opener⇄pip (`html_media_element.cc:643-699`) — this is the only "jankless move" special case and it exists **only for media elements, not iframes**.
- User activation is shared bidirectionally between PiP window and opener (`frame.cc:332-345`, `:366-380`, `:405-420`), so a click in the PiP window gives the Marcade opener page transient activation (and vice versa); `#if !BUILDFLAG(TARGET_OS_IS_ANDROID)`.

**Navigation of the PiP window**
- `DocumentPictureInPictureNavigationThrottle::MaybeCreateAndAdd` (`document_picture_in_picture_navigation_throttle.cc:17-36`): only for `IsInOutermostMainFrame()` and not same-document, when the WebContents has PiP options and `kDocumentPictureInPictureNavigation` is off (default). `WillStartRequest`/`WillCommitWithoutUrlLoader` → `CANCEL_AND_IGNORE` and **`WebContents::ClosePage` for the primary main frame** (`:61-77`).
- Belt-and-braces: `ChildContentsObserver::DidStartNavigation` (`document_picture_in_picture_window_controller_impl.cc:246-283`) also force-closes on any cross-document main-frame navigation except the initial synchronous `about:blank` commit. Same-document (hash/pushState) navigations are fine (`:258-261`).
- Neither guard applies to sub-frames — **iframes inside the PiP document can load and navigate to any URL** (verified: both check `IsInPrimaryMainFrame`/`IsInOutermostMainFrame`).
- `window.open` from the PiP window is not blocked by PiP-specific code; it goes through normal popup blocking; only *another PiP* is refused (`browser_navigator.cc:732-741`). Popups from the PiP page open in the opener's profile as normal browser windows (inference from `GetBrowserAndTabForDisposition`; no PiP-specific handling seen).
- `DidCloneToNewWebContents` → `NOTREACHED()` (`:301-308`), i.e. PiP contents can't be duplicated.

### 2. Window behavior (desktop, Browser-backed path)

- The PiP window is a `Browser` of type `TYPE_PICTURE_IN_PICTURE` (`chrome/browser/ui/browser_window/internal/create_browser_window_non_android.cc:91-102`, `public/browser_window_interface.h:152`), hosting a normal `BrowserView` with `PictureInPictureBrowserFrameView` as the frame.
- `BrowserWidget::InitBrowserWidget` (`browser_widget.cc:143-171`): `z_order = kFloatingWindow`, `visible_on_all_workspaces = true`, `remove_standard_frame = true` (except Windows, crbug.com/40273014), Windows-only screen-capture exclusion property (`features::kExcludePipFromScreenCapture`).
- Frame view (`picture_in_picture_browser_frame_view.cc`):
  - Top bar 34 px with origin/location icon, content-setting icons (camera/mic indicators), **back-to-tab** button (omitted when `disallowReturnToOpener`, `:303-314`) and **close** button (`:317-325`). Back-to-tab → `kCloseWindowAndFocusOpener`; close → `kCloseWindowOnly`.
  - Dark color mode forced (`:556-557`, TODO crbug.com/40279642).
  - Resizable via 10 px border/16 px corners (`:453-480`, `:998-1000`); `GetMinimumSize`/`GetMaximumSize` (`:500-516`).
  - "Tucking": while a file dialog is open or a browser enters fullscreen the PiP window is tucked off to the side (`SetForcedTucking`, `:866-905`; manager `ShouldFileDialogTuckPictureInPicture` `:858`), or blocked entirely (`kFileDialogsBlockPictureInPicture`, `media_switches.cc:1114`).
  - Occlusion tracker + `PictureInPictureInputProtector` protect security-sensitive dialogs from click-jacking by a PiP window overlaid on them (`picture_in_picture_input_protector.h:18-23`).
  - macOS: on any browser fullscreen, `GetWidget()->MoveToActiveFullscreenSpace()` (`:882-886`).
- **Activation / focus**: `BrowserView::CanActivate()` returns true unless an app-modal JS dialog is up (`browser_view.cc:3655-3661`) — the PiP window is a normal activatable window with keyboard focus and IME (it's a regular `BrowserView` + `WebContents`). On a user-gesture open, the contents are focused and the window activated (`browser_navigator.cc:575-582`); auto-PiP opens it inactive (`picture_in_picture_window_manager.cc:584-593`).
- **Close-on-opener events** (`document_picture_in_picture_window_controller_impl.cc`):
  - `PrimaryPageChanged` → `Close(true)` (`:156-158`) — any cross-document navigation of the opener tab.
  - `WebContentsDestroyed` (opener) → `Close(true)` (`:134-142`).
  - Child destroyed / child main-frame navigates → close (see §1).
  - Not closed on opener tab switch / minimize (verified: no visibility observer in the controller; the manager's `DocumentWebContentsObserver` only watches destruction, `picture_in_picture_window_manager.cc:123-137`).
- **Placement**: initial bounds computed on the opener's display; cached bounds reused per opener WebContents (`PictureInPictureBoundsCache`, `:432-452`, `:538-561`).
- Standalone host (`chrome/browser/ui/views/picture_in_picture/document_pip_host.cc:158-171`, README `:8-13`) replicates the same `kFloatingWindow` + `visible_on_all_workspaces` params without a `Browser`; behind `kDocumentPipStandaloneWindow` (off).

**Always-on-top mechanism, per platform (verified)**

- `ui::ZOrderLevel` (`ui/base/ui_base_types.h:51-73`): `kNormal`, `kFloatingWindow` ("traditional desktop concept of a floating window"), `kFloatingUIElement`, `kSecuritySurface`. Note `:49-50`: "For non-desktop widgets on Linux and Windows, this z-order currently does not have any effect."
- **X11**: `X11Window::SetZOrderLevel` collapses everything ≠ `kNormal` to `is_always_on_top_` and sets `_NET_WM_STATE_ABOVE` (`x11_window.cc:983-992`); `SetVisibleOnAllWorkspaces` sets `_NET_WM_DESKTOP = 0xFFFFFFFF` (`:1249-1263`, `kAllWorkspaces = -1` `:95`). Window role for PiP is `kX11WindowRolePopup` (`browser_native_widget_aura_linux.cc:60-63`).
- **Wayland**: `WaylandToplevelWindow::SetZOrderLevel` = store only, comment "Linux/Wayland doesn't support zorder level. Consider complete removal of that." (`wayland_toplevel_window.cc:402-406`); `SetVisibleOnAllWorkspaces` empty (`:883-885`); the `workspace_` field is only recorded (`:685-689`). Protocols compiled in (`third_party/wayland-protocols/BUILD.gn:10-242`) include `xdg_shell`, `xdg_decoration`, `xdg_activation`, `xdg_dialog`, `xdg_toplevel_drag`, `xdg_toplevel_icon`, `gtk_shell` (target exists but no host code references it — `grep gtk_shell ui/ozone/platform/wayland/host/` is empty), `org_kde_kwin_appmenu` — **no `xdg-toplevel-tag`, no `zaura_shell`/exo z-order, no `plasma_shell` keep-above**. `xdg_toplevel.set_app_id` receives `wayland_app_id`, which for a PiP browser is `wm_class_class` (`browser_native_widget_aura_linux.cc:73-74`) — the same as every other Chrome window, so a compositor rule can't target PiP windows by app-id. Also `CalculateOuterWindowBounds` skips positioning on Wayland (`picture_in_picture_window_manager.cc:486-495`).
- **macOS**: `NativeWidgetMac::SetZOrderLevel` → `SetWindowLevel(kCGFloatingWindowLevel)` for `kFloatingWindow` (`native_widget_mac.mm:96-104`, `:825-831`); set at init from `params.EffectiveZOrderLevel()` (`:325`). Floating windows also get `NSTrackingActiveAlways` hover tracking (`bridged_content_view.mm:449-453`). All-spaces via `SetVisibleOnAllSpaces` → `NSWindowCollectionBehaviorCanJoinAllSpaces` (`native_widget_ns_window_bridge.mm:1897`, `:2229`).
- **Windows**: `DesktopWindowTreeHostWin::SetZOrderLevel` → `SetAlwaysOnTop(order != kNormal)` (`desktop_window_tree_host_win.cc:581-587`) → `SetWindowPos(HWND_TOPMOST|HWND_NOTOPMOST, SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE)` (`hwnd_message_handler.cc:909-912`).

### 3. Iframes inside PiP / moving an iframe

- **Adopt/append path** (`appendChild`, `adoptNode`, `insertBefore` across documents): on removal from the old tree `ContainerNode` runs `ChildFrameDisconnector(child, kDisconnectSelf).Disconnect()` unless a state-preserving atomic move is in progress (`container_node.cc:877-884`, also `:922`, `:1088`), which calls `HTMLFrameOwnerElement::DisconnectContentFrame` → `ContentFrame()->Detach(FrameDetachType::kRemove)` (`html_frame_owner_element.cc:321-341`). On insertion into the new document, `HTMLFrameElementBase::InsertedInto` requests `DidNotifySubtreeInsertionsToDocument`, which calls `SetNameAndOpenURL()` when there is no `ContentFrame()` (`html_frame_element_base.cc:194-212`), i.e. **a brand-new frame and a fresh load**. `SECURITY_CHECK(!ContentFrame() || StatePreservingAtomicMoveInProgress())` (`html_frame_owner_element.cc:190-192`) guarantees a frame never survives a non-atomic re-insertion.
- **`Node.moveBefore()`** (`node.cc:735-786`): atomic move only if `isConnected() == new_child->isConnected()` **and `ShadowIncludingRoot() == new_child->ShadowIncludingRoot()`** (`:746-757`) — i.e. same document (root). Otherwise `HierarchyRequestError "State-preserving atomic move cannot be performed on nodes participating in an invalid hierarchy."` (`:766-771`). **Cross-document (opener → PiP) atomic move of an iframe is impossible.**
- The only cross-document "keep state" special case is `HTMLMediaElement::ShouldReusePlayer` (`html_media_element.cc:643-699`), explicitly limited to opener⇄PiP and same-origin. There is no equivalent for frames (verified by grep: `IsPictureInPictureWindow()` has no users in `html_frame_owner_element.cc` / frame code; `kDocumentPictureInPictureReparenting` (`media_switches.cc:545`) is an Android-only media re-parenting flag, not DOM reparenting — inference from the name/flag placement; its users were not chased).
- Consequences for Marcade: the PiP document must `document.createElement('iframe')` with the widget URL + `sandbox`/`allow` attributes; the widget's `postMessage` transport re-handshakes. Sub-frames inside PiP get the standard container policy from `allow=` against the PiP doc's default policy (§1). Sandbox flags apply as usual. Fullscreen from the widget will fail inside PiP (`fullscreen.cc:353-360`).
- Frame-count bookkeeping for atomic moves within the same document exists (`html_frame_owner_element.cc:200-213`, `:243-252`) — same-document `moveBefore` of an iframe is state-preserving (relevant only within one document).

### 4. Media-session / auto-PiP hooks

- Blink: a non-user-initiated `enterpictureinpicture` MediaSession action activates a **scoped PiP request token** instead of general user activation (`media_session.cc:435-449`; comment: prevents background tabs from "opening popups, writing to the clipboard, or entering fullscreen"). `requestWindow` consumes that token (`picture_in_picture_controller_impl.cc:429-436`, `:673-690`). So **Document PiP can be opened from an `enterpictureinpicture` handler without a gesture** when auto-PiP fires.
- Chrome auto-PiP (`chrome/browser/picture_in_picture/auto_picture_in_picture_tab_helper.cc`): triggers on tab deactivation (`OnTabActivatedChanged`, `:422-453`) or window occlusion (flag `kAutoPictureInPictureOnWindowOccluded`, off) → `MaybeEnterAutoPictureInPicture` (`:572-588`) → `MediaSession::EnterAutoPictureInPicture()`.
- `IsEligibleForAutoPictureInPicture` (`:663-731`) requires ALL of: PiP not disabled; non-opaque origin; **https or file** URL; `MeetsVideoPlaybackConditions() || IsUsingCameraOrMicrophone()`; site registered `enterpictureinpicture` action handler (`is_enter_auto_picture_in_picture_available_`, set in `MediaSessionActionsChanged` `:549-570`); no PiP window currently open; content setting `AUTO_PICTURE_IN_PICTURE` not BLOCK (ASK treated as BLOCK in Incognito).
- `MeetsVideoPlaybackConditions` (`:733-736`): `has_audio_focus_ && is_playing_ && WasRecentlyAudible() && has_safe_url_ && MeetsMediaEngagementConditions()`; media engagement (`:760-789`) is skipped when the setting is ALLOW, otherwise `MediaEngagementService::HasHighEngagement(origin)`.
- `IsUsingCameraOrMicrophone` (`:738-749`): `MediaStreamCaptureIndicator::IsCapturingUserMedia(web_contents)` — **a live getUserMedia (camera or mic) in the tab qualifies with no playback/engagement requirement** (and no Safe Browsing URL check: `MaybeEnterAutoPictureInPicture` `:575-580`).
- Only the top frame's MediaSession counts (`GetPrimaryMainRoutedFrame`, `:872-898`): the action handler must be registered by Marcade's top-level page, not by the widget iframe. A widget capturing camera/mic inside an iframe *does* count for `IsCapturingUserMedia(web_contents)` (it's per-WebContents; inference).
- The first auto-PiP shows an Allow/Block overlay in the PiP window (`AutoPipSettingOverlayView`, `picture_in_picture_window_manager.cc:745`, frame view `:333-339`).
- Browser-initiated auto-PiP without a handler ("ChAP", `kBrowserInitiatedAutomaticPictureInPictureDryRun`) is dry-run only (`media_switches.cc:408-409`).

### 5. Video PiP path

- `VideoOverlayWindowViews` (`chrome/browser/ui/views/overlay/video_overlay_window_views.cc`): a Views widget with `z_order = kFloatingWindow`, `visible_on_all_workspaces = true`, `remove_standard_frame`, `LAYER_NOT_DRAWN` (`:337-346`), `SetVisibleOnAllWorkspaces(true)` again on show (`:1746`).
- The video is a **viz surface embedded by `SurfaceId`** (`SetSurfaceId`, `:1974-1995`: `GetCompositor()->AddChildFrameSink(...)`, `SetShowSurface(...)`). No `WebContents`/`RenderWidgetHost` lives in the window, so **no DOM input can reach page content**: `OnKeyEvent` (`:605-650`) and `OnMouseEvent` (`:652-699`) only toggle overlay controls and map Space/←/→/Alt+F4 to play-pause/seek/close. Everything else is browser-drawn Views controls (play/pause, skip, next/prev, mute, back-to-tab, close, progress bar).
- Size: min `284×160` (`:109`); max `0.8 × work_area` (`:962-976`); aspect ratio locked to the video's natural size via `gfx::SizeRectToAspectRatio` (`:505`, `:1832`).
- Entry: `HTMLVideoElement::requestPictureInPicture` → `PictureInPictureControllerImpl::IsDocumentAllowed` checks frame, not-in-doc-PiP, `settings->GetPictureInPictureEnabled()`, permissions-policy `picture-in-picture` (`picture_in_picture_controller_impl.cc:64-98`).
- Android: video PiP is the Activity-level `enterPictureInPictureMode` path (not read in depth). Document PiP on Android is new: `DocumentPictureInPictureActivity` (2026) hosts the child `WebContents` in a `ThinWebView` and pins the task via `AppTask.requestWindowingLayer(WINDOWING_LAYER_PINNED)` requiring SDK ≥ 37 (`DocumentPictureInPictureActivity.java:276-313`); the native bridge closes the Activity when the C++ session ends (`document_picture_in_picture_bridge_android.cc:16-51`). Blink status is off on Android by default (`runtime_enabled_features.json5:2529`), force-enabled for `IS_DESKTOP_ANDROID` (`chrome_browser_field_trials.cc:213-216`, "disabled on other Android form factors until system fullscreen support is available (crbug.com/534397738)"), exposed as an Android chrome://flag (`about_flags.cc:11502-11505`), and disabled on WebView (`aw_field_trials.cc:323-325`). `AdjustRequestedSizeIfNecessary` is bypassed on Android (`picture_in_picture_window_manager.cc:314-315`).

### 6. Other always-on-top powers (IWA / PWA / Chrome Apps)

- `WebContentsDelegate::GetIsAlwaysOnTop()` exists (`content/public/browser/web_contents_delegate.h:516-517`) and feeds `visual_properties.always_on_top` (`render_widget_host_impl.cc:1228`) → Blink `Page::SetAlwaysOnTop` → `window.alwaysOnTop` (`local_dom_window.cc:1668-1672`, `window.idl:56`). `window.open(url, name, "alwaysontop")` is parsed (`create_window.cc:83-84`, `:216-217`, `window_features.mojom:20`). **But** `RuntimeEnabledFeatures::WindowOpenAlwaysOnTop` is `status: "test"` (`runtime_enabled_features.json5:7512-7514`) and the Chrome delegate returns `false` with `TODO(https://crbug.com/546631275): Return true when this browser represents an always-on-top popup.` (`browser_web_contents_delegate.cc:1145-1149`). No browser-side consumer of `window_features.always_on_top` exists in `chrome/browser/ui` (grep empty). → an "always-on-top popup" web feature is being prototyped but is not usable today.
- Chrome Apps (`chrome.app.window` `alwaysOnTop`) map to `kFloatingWindow` (`chrome/browser/ui/views/apps/chrome_native_app_window_views.cc:133-135`) — legacy platform-app API, ChromeOS-only for third parties (inference; not available to web pages).
- `chrome/browser/web_applications` and `chrome/browser/ui/web_applications` contain **no** `always_on_top`/`SetZOrderLevel` code (grep empty). IWAs only get the extra ability to be a Document-PiP *opener* (`isolated-app:` scheme allowed, `picture_in_picture_window_manager.cc:604-609`). Nothing beyond PiP gives a web page an always-on-top window.

---

## (d) Open questions

1. **Wayland**: the no-op `SetZOrderLevel` means on GNOME/KDE Wayland the PiP window is only above other windows while focused/at the top of the stack. Whether `xdg-toplevel-tag-v1` (merged into wayland-protocols upstream in 2025) will be adopted by Chromium is not visible in this tree; crbug.com/374244479 is the tracking bug. Marcade cannot influence this from the web; users on KDE can add a window rule keyed on title ("Picture in Picture"?) — the window title source was not verified here.
2. `media::kDocumentPictureInPictureReparenting` (Android-default-on): I did not trace its users; it may relate to re-parenting the child `WebContents` between Activity and tab, not DOM nodes.
3. Whether a `<iframe>` inside PiP can itself request `picture-in-picture` for a video (permission policy default for `picture-in-picture` is `*`; `IsDocumentAllowed` returns `kDocumentPip` for any doc whose *own* window is PiP — for a sub-frame `DomWindow()->IsPictureInPictureWindow()` is false, so it might slip through; not tested).
4. Behaviour when the opener is a PWA window (`app_name` propagation `browser_navigator.cc:311-320`) — the PiP window becomes part of the app; effect on Wayland app-id not verified.
5. Exact window title / `_NET_WM_NAME` for PiP under X11 (useful for WM rules) — not read.

---

## (e) Sources

All paths under `/var/home/t/projects/browser-src/chromium` (HEAD 379c68974dd6, 2026-09-26):

- `third_party/blink/renderer/modules/document_picture_in_picture/{document_picture_in_picture.cc,document_picture_in_picture.idl,document_picture_in_picture_options.idl,picture_in_picture_controller_impl.cc}`
- `third_party/blink/renderer/core/frame/{local_dom_window.cc,frame.cc,picture_in_picture_controller.h}`
- `third_party/blink/renderer/core/page/create_window.cc`
- `third_party/blink/renderer/core/dom/{node.cc,container_node.cc,document.cc}`
- `third_party/blink/renderer/core/html/{html_frame_owner_element.cc,html_frame_element_base.cc,media/html_media_element.cc}`
- `third_party/blink/renderer/core/fullscreen/fullscreen.cc`
- `third_party/blink/renderer/core/loader/document_loader.cc`
- `third_party/blink/renderer/core/execution_context/security_context_init.cc`
- `third_party/blink/renderer/modules/mediasession/media_session.cc`
- `third_party/blink/renderer/platform/runtime_enabled_features.json5`
- `content/browser/picture_in_picture/{document_picture_in_picture_window_controller_impl.cc,document_picture_in_picture_navigation_throttle.cc}`
- `content/browser/renderer_host/{render_frame_host_impl.cc,render_widget_host_impl.cc}`, `content/browser/web_contents/web_contents_impl.cc`, `content/renderer/render_frame_impl.cc`, `content/public/browser/web_contents_delegate.h`
- `chrome/browser/picture_in_picture/{picture_in_picture_window_manager.cc,auto_picture_in_picture_tab_helper.cc,picture_in_picture_input_protector.h,document_picture_in_picture_bridge_android.cc}`
- `chrome/browser/ui/views/frame/{browser_widget.cc,browser_view.cc,picture_in_picture_browser_frame_view.cc,browser_native_widget_aura_linux.cc}`
- `chrome/browser/ui/views/overlay/video_overlay_window_views.cc`
- `chrome/browser/ui/views/picture_in_picture/{document_pip_host.cc,README.md}`
- `chrome/browser/ui/navigator/browser_navigator.cc`, `chrome/browser/ui/browser_window/internal/create_browser_window_non_android.cc`
- `chrome/browser/ui/browser_web_contents_delegate/browser_web_contents_delegate.cc`
- `chrome/browser/ui/views/apps/chrome_native_app_window_views.cc`
- `chrome/browser/media/webrtc/capture_policy_utils.cc`
- `chrome/browser/{chrome_browser_field_trials.cc,about_flags.cc}`, `chrome/browser/flags/android/chrome_feature_list.cc`, `android_webview/browser/aw_field_trials.cc`
- `chrome/android/java/src/org/chromium/chrome/browser/media/DocumentPictureInPictureActivity.java`, `chrome/browser/android/tab_web_contents_delegate_android.cc`
- `chrome/common/chrome_features.cc`, `media/base/media_switches.cc`
- `ui/base/ui_base_types.h`, `ui/ozone/platform/x11/x11_window.cc`, `ui/ozone/platform/wayland/host/{wayland_toplevel_window.cc,wayland_toplevel_window.h,xdg_toplevel.cc}`, `ui/views/widget/native_widget_mac.mm`, `components/remote_cocoa/app_shim/{bridged_content_view.mm,native_widget_ns_window_bridge.mm}`, `ui/views/widget/desktop_aura/desktop_window_tree_host_win.cc`, `ui/views/win/hwnd_message_handler.cc`
- `third_party/wayland-protocols/BUILD.gn` (note: `third_party/wayland-protocols/src` is empty in this depth-1 clone; protocol list taken from BUILD.gn targets)

Bug references seen in code (not fetched): crbug.com/374244479 (Wayland z-order), crbug.com/1402928 (fullscreen in doc PiP), crbug.com/534397738 (Android form factors), crbug.com/546631275 (always-on-top popup), crbug.com/40066780 (allowed opener schemes), crbug.com/40273014 (Windows frame), crbug.com/40279642 (light mode).
