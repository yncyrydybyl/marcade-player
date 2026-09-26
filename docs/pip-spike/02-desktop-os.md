# 02 — Desktop OS / windowing layer: how "always on top" PiP really works

Research date: 2026-09-26. Local machine used for verification: Fedora 44, GNOME Shell / Mutter **50.4**, Wayland session (`XDG_SESSION_TYPE=wayland`), browsers are all Flatpaks: Chrome **154.0.8037.57**, Firefox **156.0.1**, Brave **1.96.59**. PaperWM installed (extension v148) and checked out at `/home/t/projects/PaperWM`.

Legend: **[V]** verified against a primary source (link given) · **[L]** verified locally on the user's machine · **[U]** unverified / inferred.

---

## (a) Executive summary

1. **On native Wayland there is no protocol a normal app can use to say "keep my window above others".** xdg-shell has no such state; `gdk_window_set_keep_above()` is a documented no-op on Wayland (Mozilla's Martin Stránský, bug 1536747) and Chromium's `WaylandToplevelWindow::SetZOrderLevel()` literally only stores the value (`// TODO(crbug.com/374244479): Linux/Wayland doesn't support zorder level`). **So Chrome video PiP *and* Chrome Document PiP are not always-on-top on GNOME Wayland today** — including on this machine (Chrome 154 Flatpak runs `--ozone-platform=wayland`). [V][L]
2. **Two protocol efforts exist, neither solves it for Chrome on GNOME:**
   - `xdg_toplevel_tag_v1` (wayland-protocols **1.43**, staging, author Xaver Hugl/KDE) is an *identity* protocol ("tag this toplevel 'pip video'"), not a stacking request. Compositors: KWin **Plasma 6.4** (merged 2025-04-28), Mutter **GNOME 49** (merged 2025-04-29, used only "to set their initial size and position"), Sway **1.12** (2026-05-25, also as `for_window` criteria), Hyprland (has `src/protocols/XDGTag.cpp`). Mutter 50.4 on this machine advertises `xdg_toplevel_tag_manager_v1`. **Chrome 154 does not implement it** (no `xdg_toplevel_tag` string in the binary; Chromium's `third_party/wayland-protocols/BUILD.gn` has no toplevel-tag target). Firefox 156 does not use it for PiP either. [V][L]
   - `xx-pip-v1` / "xdg-pip" (wayland-protocols **MR !132**, author Vlad Zahorodnii/KDE, **opened 2021-12-22, still open, last activity 2026-08-18**) creates a real PiP surface role placed "in the overlay layer above all windows, including fullscreen windows". Implemented by **KWin ≥ Plasma 6.5** (MR !3612 merged 2025-06-12) behind env var `KWIN_WAYLAND_SUPPORT_XX_PIP_V1=1` (still env-gated in 6.6 per KDE Discuss), and by **Firefox ≥ 141** (bug 1970372; pref `widget.wayland.experimental.pip.enabled`, default true; Firefox 156 Flatpak binary contains `xx_pip_v1`). Firefox only uses it for **media** PiP (`mPiPType == PiPType::MediaPiP`), not Document PiP. **Mutter does not implement it** (no `xx_pip`/`ext_pip` global in libmutter-18); GNOME issue #1258 "Firefox PiP not always on top on Wayland" is **still open** (2020-05-17 → today). **Chrome does not implement it.** [V][L]
3. **Only the user (or a compositor extension/rule) can grant always-on-top on GNOME.** Practical levers on this machine: window menu (Alt+Space → "Always on Top"), GNOME Shell extensions that call `meta_window.make_above()` on title match ("PiP on top" matches Chrome's *video* PiP title "Picture in picture" but **not** a Document PiP window, whose title is the page's), PaperWM `winprops` with `scratch_layer: true` (calls `make_above()` + `stick()`), or running Chrome under **XWayland** (`--ozone-platform=x11`) where Chromium sets `_NET_WM_STATE_ABOVE` and Mutter honours it. [V][L]
4. **KDE Plasma** is the friendliest Linux target: KWin window rules can force "Keep above" and match on **window tag** (Plasma 6.4+), and 6.5+ has the experimental PiP role. **Sway/Hyprland/labwc/river** solve it via user config (`for_window ... floating enable, sticky enable`; Hyprland `float`/`pin`); Hyprland users report title-matching flakiness. COSMIC has per-window "sticky" only (feature request open). [V]
5. **macOS**: Chromium maps `ZOrderLevel::kFloatingWindow` → `kCGFloatingWindowLevel` (= `NSFloatingWindowLevel`, 3) and `visible_on_all_workspaces` → `NSWindowCollectionBehaviorCanJoinAllSpaces`. Any app may do this. **But Chrome PiP does not set `NSWindowCollectionBehaviorFullScreenAuxiliary`**, so it disappears behind full-screen apps (GoogleChromeLabs issue #57, open since 2020; crbug 1205662). Safari's PiP is the system PiP (AVKit `AVPictureInPictureController`, macOS 10.15+), which does float over full-screen Spaces. [V]
6. **Windows**: Chromium → `SetWindowPos(hwnd, HWND_TOPMOST, …)` (`HWNDMessageHandler::SetAlwaysOnTop`). Any process can do it; the "topmost band" is a z-order property per virtual desktop. Edge PiP is the same Chromium code plus extra controls (June 2025). Users can override with PowerToys "Always On Top". [V]
7. **Extension APIs don't help**: `chrome.windows.Window.alwaysOnTop` is read-only; `windows.create()`/`update()` have no such parameter; W3C WebExtensions proposal #443 is open and "opposed by Safari"; Firefox's `window.open(..., "alwaysontop")` is chrome-privileged only (bug 1519893, Firefox 66, Windows). [V]

**Bottom line for Marcade**: Document PiP gives real always-on-top on **Windows** and **macOS (non-fullscreen Spaces)**, and on **Linux X11/XWayland**; on **native Wayland it depends entirely on the compositor/user** (KDE rules, tiling-WM config, GNOME extensions). A desktop wrapper (Tauri/Electron) inherits exactly the same OS limits — on GNOME Wayland *no* app can self-grant always-on-top; it can only ask a KWin-like compositor via `xx-pip-v1` or a KDE-specific protocol, or ship a GNOME Shell extension.

---

## (b) Table: platform / compositor × mechanism

| Platform / compositor | OS-level mechanism for "always on top" | What Chrome video PiP does | What Chrome **Document** PiP does | What Firefox PiP does | App-requestable? | User-controllable? |
|---|---|---|---|---|---|---|
| **Windows 10/11** | `SetWindowPos(HWND_TOPMOST)` / `WS_EX_TOPMOST` [V] | `params.z_order = kFloatingWindow` → `HWND_TOPMOST` [V] | same (`BrowserWidget::InitBrowserWidget`, TYPE_PICTURE_IN_PICTURE) [V] | `WS_EX_TOPMOST` via chrome-only `alwaysontop` feature (bug 1519893) [V] | Yes, any process | Yes (PowerToys Always On Top; Task View "show on all desktops") |
| **macOS** | `NSWindow.level = .floating` (3); `collectionBehavior` `.canJoinAllSpaces`, `.fullScreenAuxiliary` [V] | `kCGFloatingWindowLevel` + `CanJoinAllSpaces`; **no** `FullScreenAuxiliary` → hidden behind full-screen apps [V] | same code path [V] | floats (own NSWindow, level floating) [U]; no fullscreen-Space support reported | Yes, any app | Not natively (3rd-party tools) |
| **macOS Safari** | System PiP (AVKit / PIPAgent) [V for AVKit] | n/a | n/a | n/a | Only via AVKit, video/sample-buffer content | Corner pinning, resize |
| **Linux X11 (any EWMH WM: Xfce/xfwm4, Cinnamon/Muffin, KWin-X11, Mutter-X11, i3, Openbox…)** | `_NET_WM_STATE_ABOVE` [V] | `X11Window::SetZOrderLevel` → `_NET_WM_STATE_ABOVE` [V] | same [V] | `gtk_window_set_keep_above()` → `_NET_WM_STATE_ABOVE` [V] | Yes (WM policy may ignore) | Yes (WM menus) |
| **XWayland under Mutter/KWin** | X11 client → `_NET_WM_STATE_ABOVE`, honoured by compositor | on top if Chrome runs `--ozone-platform=x11` [V, bugzilla reports for FF] | same | on top when Firefox uses XWayland (bug 1702854 reports) [V] | Yes | Yes |
| **GNOME / Mutter (Wayland)** 46–50 | None for apps. Mutter honours `_NET_WM_STATE_ABOVE` only for X11 clients; `xdg_toplevel_tag_v1` since **49** (size/position memory only); no `xx-pip`; no layer-shell ("no interest") [V][L] | **not on top** (`SetZOrderLevel` no-op) [V][L] | **not on top** [V][L] | **not on top**; right-click opens WM menu (bug 1536747 fix, Firefox 71) [V] | **No** | Yes: Alt+Space → "Always on Top"; extensions (`make_above()`); PaperWM scratch layer |
| **KDE Plasma 6 / KWin (Wayland)** | KWin window rules "Keep above" (force), matching on class/title/**tag** (6.4+); `xx-pip-v1` role (6.5+, env-gated) [V] | not on top unless rule | not on top unless rule | **on top via xx-pip-v1** on 6.5+ with `KWIN_WAYLAND_SUPPORT_XX_PIP_V1=1` (Firefox ≥141) [V] | Only via xx-pip (Firefox media PiP) | Yes: titlebar menu / rules / `kwin-pip` scripts |
| **Sway 1.11/1.12 (wlroots)** | `for_window [title="…"] floating enable, sticky enable`; 1.12 adds `xdg_toplevel` tag criteria [V] | needs rule | needs rule | needs rule | No (tag only helps matching) | Config |
| **Hyprland** | `windowrule = float` / `pin` (pinned = visible on all workspaces, above); `src/protocols/XDGTag.cpp` present [V]; `xdgTag:` matcher [U] | needs rule | needs rule | needs rule; users report rules only apply first time (issues #2942/#2943/#3331) | No | Config |
| **labwc** | window rules: `skipTaskbar`, `fixedPosition`, `allowAlwaysOnTop` (X11 only) … no keep-above for Wayland clients in config doc; `ToggleAlwaysOnTop` action exists [V] | needs user action | needs user action | needs user action | No | Menu/keybind |
| **river** | `riverctl rule-add … float`; floating views stack above tiled; no explicit keep-above rule in `riverctl(1)` [V] | float rule | float rule | float rule | No | Config |
| **COSMIC (cosmic-comp)** | per-window "Sticky" toggle; no per-app always-on-top rules (feature request pop-os/cosmic-epoch #2895 open) [V] | manual | manual (CSD windows can't be right-clicked → issue #1302) | manual | No | Partly |
| **Weston** | No client-requestable stacking for xdg clients [U] | no | no | no | No | No |
| **niri** | window rule `open-floating true` (floating layer above tiled) [U] | rule | rule | rule | No | Config |

---

## (c) Detailed findings

### 1. Linux / Wayland

#### 1.1 The protocol landscape

* **xdg-shell** (`xdg_toplevel` states: maximized, fullscreen, resizing, activated, tiled_*, suspended) has **no "above"/"keep-above" state**. [V] https://wayland.app/protocols/xdg-shell
* **`xdg_toplevel_tag_v1`** — wayland-protocols **1.43** (Phoronix: https://www.phoronix.com/news/Wayland-Protocols-1.43), spec https://wayland.app/protocols/xdg-toplevel-tag-v1, upstream MR https://gitlab.freedesktop.org/wayland/wayland-protocols/-/merge_requests/238. Interface `xdg_toplevel_tag_manager_v1` v1 (staging), requests `set_toplevel_tag(toplevel, tag)` and `set_toplevel_description(toplevel, description)`. Spec text: the tag lets the compositor identify a toplevel across restarts so it "can be used to restore properties like position, size, **'always on top'**" and lets users "create rules that change compositor behavior for specific windows". **It is a hint for rules/persistence, not a request for stacking.** [V]
  * **Mutter**: MR !4043 "wayland: Implement toplevel tag protocol", **merged 2025-04-29, milestone GNOME 49**; description: "It allows to identify unique toplevels (windows) in order to **set their initial size and position**." https://gitlab.gnome.org/GNOME/mutter/-/merge_requests/4043 (via GitLab API). Local: `strings /usr/lib64/libmutter-18.so.0` on Mutter 50.4 lists `xdg_toplevel_tag_manager_v1`, `xx_session_manager_v1`, `gtk_shell1` — and **no** `xx_pip`, `ext_pip`, or `zwlr_layer_shell`. libmutter exports `meta_window_get_tag()` / `meta_window_get_description()`, so a GNOME Shell extension *could* match on tag — if the browser set one. [V][L]
  * **KWin**: MR !6444 "wayland: add support for the xdg toplevel tag protocol", **merged 2025-04-28, milestone 6.4**. https://invent.kde.org/plasma/kwin/-/merge_requests/6444. KWin `src/rules.cpp` has `Rules::matchTag()` and the rules KCM adds a "Window tag" matcher (`rulesmodel.cpp`: `i18n("Window tag")`). [V]
  * **Sway**: PR #8802 (emersion) "Add support for xdg-toplevel-tag-v1" merged 2025-07-16; shipped in **Sway 1.12 (2026-05-25, wlroots 0.20)**: "Wire up xdg-toplevel-tag-v1 / Add xdg_toplevel tag to IPC / Add xdg_toplevel tag to criteria". https://github.com/swaywm/sway/pull/8802 , https://github.com/swaywm/sway/releases/tag/1.12 [V]
  * **Hyprland**: `src/protocols/XDGTag.cpp/.hpp` exist in main. https://github.com/hyprwm/Hyprland/tree/main/src/protocols [V]; the `xdgTag:` window-rule matcher is [U] (wiki fetch blocked).
  * **cosmic-comp**: no `toplevel_tag` handler file in `src/wayland/handlers/` as of today (only foreign_toplevel_list / toplevel_info / toplevel_management). [V, weak]
  * **Chromium**: not implemented. `third_party/wayland-protocols/BUILD.gn` targets include `xdg_toplevel_drag_protocol`, `xdg_toplevel_icon_protocol`, `xdg_dialog_protocol`, `xx_session_management_protocol` … but **no toplevel-tag and no pip**. The Chrome 154 Flatpak binary contains `xdg_toplevel_drag_*` and `xx_session_*` strings and **no** `xdg_toplevel_tag*`/`xx_pip*`. Brave 1.96 same. [V][L]
  * **Firefox**: not used for PiP (GTK3; `nsWindow.cpp` / `nsWindowWayland.cpp` contain no `toplevel_tag`). [V]
* **`xdg-pip` / `xx-pip-v1`** — wayland-protocols **MR !132** "xdg-pip: Add new protocol", author Vlad Zahorodnii (KDE), **created 2021-12-22, state: opened, last updated 2026-08-18**. Rationale from the MR: "xdg_toplevel surfaces are not suitable for picture-in-picture windows because they need to be excluded from listing in the taskbar or docks and be placed above all other windows"; PiP windows can be moved/resized; built on `xdg_surface`. Consensus (esp. on input capabilities) still missing per bug 1621261 discussion. https://gitlab.freedesktop.org/wayland/wayland-protocols/-/merge_requests/132 (GitLab API; HTML is behind Anubis) [V]
  * **KWin**: MR !3612 "wayland: Implement xx-pip-v1", **merged 2025-06-12, milestone 6.5**: "These windows are placed in the overlay layer above all windows, including fullscreen windows. This is an experimental version of the protocol." https://invent.kde.org/plasma/kwin/-/merge_requests/3612 . KDE blog (2025-06-14): https://blogs.kde.org/2025/06/14/this-week-in-plasma-wayland-pip-and-accessibility/ . Gated by env var `KWIN_WAYLAND_SUPPORT_XX_PIP_V1=1` (bug 1621261 comments; KDE Discuss thread for 6.6 confirms still env-gated: https://discuss.kde.org/t/picture-in-picture-don-t-work-in-full-screen-mode-with-kwin-wayland-support-xx-pip-v1-1/46073). [V]
  * **Firefox**: bug 1970372 "Prototype wayland PiP using xx-pip-v1" — RESOLVED FIXED, **Firefox 141**. https://bugzilla.mozilla.org/show_bug.cgi?id=1970372 . Source (`widget/gtk/nsWindowWayland.cpp` ~L2003): used only when `mPiPType == PiPType::MediaPiP && StaticPrefs::widget_wayland_experimental_pip_enabled_AtStartup()` and the compositor advertises `xx_pip_shell_v1`; creates the surface with `xx_pip_shell_v1_get_pip`, sets app_id `org.mozilla.<app>`, implements move/resize via `xx_pip_v1_move/resize`. Pref `widget.wayland.experimental.pip.enabled` = **true** (mirror once) in `StaticPrefList.yaml`. Firefox 156 Flatpak `libxul.so` contains `xx_pip_v1`, `xx_pip_shell_v1`. Firefox's `nsWindow.cpp` also has a `PiPType::DocumentPiP` value (so a Document-PiP-like window type exists internally), but the xx-pip path is **Media PiP only**. [V][L]
  * **Mutter**: not implemented; Mutter issue #1258 "Firefox Picture-in-Picture mode not always on top on Wayland" **open since 2020-05-17** (last update 2023-08-02). Robert Mader (2020, in bug 1536747): "If someone came up with a protocol proposal that does not break security assumptions we'd be open for it"; GNOME devs in bug 1621261: no interest in layer-shell; "Users can do this by right-clicking on any window and making it always-on-top, but applications don't have the ability to do this for them." https://gitlab.gnome.org/GNOME/mutter/-/issues/1258 , https://bugzilla.mozilla.org/show_bug.cgi?id=1536747 , https://bugzilla.mozilla.org/show_bug.cgi?id=1621261 [V]
  * **Chromium**: not implemented (see above). [V][L]
* **wlr-layer-shell**: gives overlay-layer surfaces but is meant for shell components (panels, launchers); Mutter refuses to implement it; KWin implements it but restricts it to trusted clients [U for KWin restriction]. Not a browser option.
* **KDE plasma-shell (`org_kde_plasma_surface`)**: roles (panel, OSD, notification, tooltip…) for Plasma's own shell; browsers don't speak it; whether KWin gates it for arbitrary clients was not verified. [U]

#### 1.2 How the browsers actually behave on Wayland

* **Chromium (Ozone/Wayland)**: `WaylandToplevelWindow::SetZOrderLevel()` stores `z_order_` and does nothing else (`// TODO(crbug.com/374244479): Linux/Wayland doesn't support zorder level. Consider complete removal of that.`) https://github.com/chromium/chromium/blob/main/ui/ozone/platform/wayland/host/wayland_toplevel_window.cc . The video PiP widget (`VideoOverlayWindowViews::Create`) and the Document PiP browser widget (`BrowserWidget::InitBrowserWidget`, `TYPE_PICTURE_IN_PICTURE`) both set `params.z_order = ui::ZOrderLevel::kFloatingWindow; params.visible_on_all_workspaces = true;` — honoured on X11/Win/mac, ignored on Wayland. `PictureInPictureWindowManager` also notes "ozone/wayland don't allow clients to control windows in global screen coordinates", so PiP can't even be positioned. Video PiP title: `IDS_PICTURE_IN_PICTURE_TITLE_TEXT` ("Picture in picture"), widget name `PictureInPictureWindow`. Chromium bugs: 1151640 "Wayland's picture in picture isn't always on top", 40285423 (issues.chromium.org requires login). Chrome ≥ **140** defaults `--ozone-platform-hint=auto` (Wayland when available) — https://www.phoronix.com/news/Chrome-Auto-Ozone-Platform ; local Chrome 154 Flatpak indeed runs with `--ozone-platform=wayland`. [V][L]
* **Firefox (GTK3)**: `nsWindow::Create()` calls `gtk_window_set_keep_above(GTK_WINDOW(mShell), TRUE)` when `mAlwaysOnTop` — a no-op on Wayland; on X11 it sets `_NET_WM_STATE_ABOVE`. Wayland: bug 1536747 (fixed Firefox 71 by letting right-click open the compositor's window menu so the user can pick "Always on Top"); bug 1621261 (wayland-pip meta, **still NEW**); bug 1739604; bug 1702854 (reports PiP stays on top under XWayland but not native Wayland). Firefox 121+ uses Wayland by default. [V]

#### 1.3 Per-compositor notes

* **GNOME / Mutter 46–50**: no app-requestable above state; Mutter keeps X11 `_NET_WM_STATE_ABOVE` (so XWayland browsers work). Window menu "Always on Top" is per-window and not remembered (Fedora discussion). GNOME keybindings on this machine: `activate-window-menu = <Alt>space`, `toggle-above` unset (`gsettings get org.gnome.desktop.wm.keybindings toggle-above` → `[]`; you can bind it). `org.gnome.Shell.Eval` over D-Bus is disabled (`(false, '')`) — use Looking Glass instead. [L]
  * **Extensions** (all work by title-matching and calling `meta_window.make_above()`/`stick()`):
    * "PiP on top" (Rafostar, extensions.gnome.org/extension/4691) — `_checkTitle()` matches `'Picture-in-Picture'`, `'Picture in picture'`, `'Picture-in-picture'`, `* - PiP`, TelegramDesktop… https://github.com/Rafostar/gnome-shell-extension-pip-on-top/blob/main/extension.js . Chrome **video** PiP ("Picture in picture") is matched; a **Document PiP** window (title = the page's `<title>`/origin) is **not**. [V]
    * Stensel8 fork "pip-on-top-patch" (adds wm_class checks for Chromium browsers/Brave/Yandex) https://github.com/Stensel8/gnome-shell-extension-pip-on-top-patch [V]
    * "Firefox PiP Always on Top" (ext 5306), "In Picture" (ext 8692, Wayland, position/size + optional always-on-top), "GNOME Window Rules" (graham00: sticky/always-on-top by title or class regex — https://github.com/graham00/gnome-shell-extension-gnome-window-rules) — the last is the one that can catch a Document PiP by regex on wm_class + title. "Picture-in-Picture Always on Top" (ext 10414, Chromium) currently returns 404. [V]
  * **PaperWM** (installed v148, shell 45–50; older checkout at `/home/t/projects/PaperWM` from 2022): `scratch.js` `makeScratch()` does `metaWindow.make_above(); metaWindow.stick();` and `winprops` (`settings.js`, `defwinprop({... scratch_layer: true})`) can auto-float windows matched by `wm_class`/`title` (configurable in PaperWM prefs → Winprops). A winprop `{ wm_class: "Google-chrome", title: /^Picture in picture$/, scratch_layer: true }` (or a title regex for the Document PiP page title) would make the PiP window always-on-top and sticky automatically. Note PaperWM's `tiling.js` also `make_above()`s floating windows. [L]
* **KDE Plasma 6.x / KWin**: Window Rules ("Window matching": class, role, types, title, machine, **Window tag** since 6.4; "Arrangement & Access": Keep above/below, Skip taskbar/pager/switcher, all desktops). Docs: https://docs.kde.org/stable_kf6/en/kwin/kcontrol/windowspecific/index.html ; kwinrulesrc example for Chromium PiP: `above=true, aboverule=2, title=Picture in picture, titlematch=3, skiptaskbar=true, desktop=-1` (Medium write-up). Also `kwin-pip` KWin script https://github.com/joelkurian/kwin-pip . 6.5+ xx-pip (Firefox media PiP only). Users report Firefox PiP losing "keep above" on interaction (Mozilla Connect). [V]
* **Sway**: `for_window [app_id="firefox" title="^Picture-in-Picture$"] floating enable, sticky enable`; 1.12 adds tag criteria. [V]
* **Hyprland**: `windowrulev2 = float, class:(firefox), title:^(Picture-in-Picture)$` + `windowrulev2 = pin, …`; known issues #2942/#2943/#3331 (rule applied only first time because title changes after map). https://github.com/hyprwm/Hyprland/issues/2943 [V]
* **labwc**: `labwc-config(5)` windowRules: `serverDecoration`, `skipTaskbar`, `skipWindowSwitcher`, `ignoreFocusRequest`, `ignoreConfigureRequest`, `allowAlwaysOnTop` ("allows a X11 window to control its always-on-top" — i.e. honours `_NET_WM_STATE_ABOVE` only if allowed), `fixedPosition`. https://labwc.github.io/labwc-config.5.html [V]
* **river**: `riverctl rule-add` supports float/no-float, ssd/csd, fullscreen, tags, output, position, dimensions — no keep-above; floating views are above tiled. https://man.archlinux.org/man/riverctl.1 [V]
* **COSMIC**: `ToggleSticky` per window, no default keybinding; feature request for automatic PiP always-on-top + sticky open (pop-os/cosmic-epoch #2895); CSD PiP windows can't be right-clicked to pin (#1302). [V]
* **Wayfire**: issue #1306 "Allow picture-in-picture windows to be sticky and always on top". [V, not read in depth]
* **Xfce (xfwm4, X11), Cinnamon (Muffin, X11 default)**: EWMH `_NET_WM_STATE_ABOVE` works, so Chrome/Firefox PiP is on top. Their Wayland sessions are experimental and not covered here. [U]

#### 1.4 Flatpak / sandbox

* All three Flatpaks here expose `sockets=wayland;x11` (Firefox additionally `fallback-x11`). The sandbox passes the Wayland socket straight through; **no portal is involved in window stacking**, so Flatpak vs native changes nothing about what protocols exist — the compositor and the browser's own protocol support decide. [L]
* Consequence: Chrome Flatpak = native Wayland (since Chrome 140 "auto"), so **no** on-top. Forcing XWayland for Chrome (`flatpak run com.google.Chrome --ozone-platform=x11`, or `~/.var/app/com.google.Chrome/config/chrome-flags.conf` with `--ozone-platform=x11`) restores `_NET_WM_STATE_ABOVE` (at the cost of fractional-scaling blur). Firefox: `MOZ_ENABLE_WAYLAND=0` for XWayland. [L for perms; V for mechanism]

### 2. macOS

* **AppKit mechanisms** (Apple docs): `NSWindow.Level` — `.normal` 0, `.floating` 3 ("Useful for floating palettes"), `.modalPanel` 8, `.mainMenu` 24, `.statusBar` 25, `.popUpMenu` 101, `.screenSaver` 1000. `NSWindow.CollectionBehavior.canJoinAllSpaces` (10.5; "The window can appear in all spaces. The menu bar behaves this way."), `.fullScreenAuxiliary` (10.7; "The window displays on the same space as the full screen window."). https://developer.apple.com/documentation/appkit/nswindow/level-swift.struct , …/collectionbehavior-swift.struct/canjoinallspaces , …/fullscreenauxiliary [V]
* **Chromium**: `CGWindowLevelForZOrderLevel()` maps `kNormal → kCGNormalWindowLevel`, `kFloatingWindow → kCGFloatingWindowLevel` (menus → popup level), `kFloatingUIElement → kCGStatusWindowLevel` (`ui/views/widget/native_widget_mac.mm`). `NativeWidgetNSWindowBridge::SetWindowLevel()` also ORs in `NSWindowCollectionBehaviorManaged` (so the floating window still participates in Mission Control/Spaces). `SetVisibleOnAllSpaces()` → `gfx::SetNSWindowVisibleOnAllWorkspaces` (CanJoinAllSpaces). `SetCanAppearInExistingFullscreenSpaces(true)` would set `NSWindowCollectionBehaviorFullScreenAuxiliary`, but **no PiP code path calls it** (grep of `video_overlay_window_views.cc`, `browser_widget.cc`, `browser_view.cc`, `picture_in_picture_window_manager.cc`). Result: Chrome PiP (video & document) floats above normal windows on all Spaces but **not over full-screen apps** — GoogleChromeLabs/picture-in-picture-chrome-extension#57 (open 2020-09-16, last activity 2026-05-11; crbug 1205662). https://github.com/chromium/chromium/blob/main/components/remote_cocoa/app_shim/native_widget_ns_window_bridge.mm , https://github.com/GoogleChromeLabs/picture-in-picture-chrome-extension/issues/57 [V]
* **Safari**: uses the system PiP — AVKit `AVPictureInPictureController` ("user-initiated Picture in Picture playback of video in a floating, resizable window", macOS 10.15+). The window is owned by the system (PIPAgent process [U]), can be pinned to corners, and shows over full-screen apps/Spaces (Safari user guide; widely reported). Content is video only (AVPlayerLayer / sample-buffer layer), which is why it's system-owned and why Safari has no Document PiP. https://developer.apple.com/documentation/avkit/avpictureinpicturecontroller [V]
* **Sequoia (15)**: Safari "Video Viewer" (full-window video with a button into PiP). **Tahoe (26)**: minimum PiP window size much larger than on Sequoia (lapcatsoftware, 2026-03). No API change relevant to app-level floating windows found. [V, secondary]
* Limits: `.floating` level does not cross into another app's full-screen Space without `.fullScreenAuxiliary` + `.canJoinAllSpaces`; a Tauri/Electron wrapper can set both (Electron `setAlwaysOnTop(true, 'floating')` + `setVisibleOnAllWorkspaces(true, {visibleOnFullScreen: true})`) — that is the one thing a wrapper adds over Chrome on macOS. [U for Electron API detail]

### 3. Windows

* **Win32**: `SetWindowPos(hWnd, HWND_TOPMOST, …)` — "Places the window above all non-topmost windows. The window maintains its topmost position even when it is deactivated"; `HWND_NOTOPMOST` removes it; owned windows of a topmost window become topmost; bringing to top requires `SetForegroundWindow` permission. https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setwindowpos [V]
* **Chromium**: `DesktopWindowTreeHostWin::SetZOrderLevel()` collapses every non-normal level to `HWNDMessageHandler::SetAlwaysOnTop(true)` → `::SetWindowPos(hwnd(), HWND_TOPMOST, 0,0,0,0, SWP_NOMOVE|SWP_NOSIZE|…)`; `IsAlwaysOnTop()` reads `WS_EX_TOPMOST`. Document PiP fade-in is disabled on Windows (resizable windows can't be translucent, crbug 425711450). https://github.com/chromium/chromium/blob/main/ui/views/win/hwnd_message_handler.cc [V]
* **Edge**: same Chromium PiP; "enhanced controls" (pause/seek/skip, resize/drag) rolled out 2025-06-06 — https://blogs.windows.com/msedgedev/2025/06/06/debuting-new-enhanced-controls-for-picture-in-picture-in-microsoft-edge/ . No Edge-specific PWA "always on top"/mini-mode API found; Microsoft Community Hub thread is a user request. [V]
* **Windows 11 semantics**: `WS_EX_TOPMOST` is a z-order property inside the window's virtual desktop; visibility on all desktops is a separate Task View option ("Show this window on all desktops"). Chromium's `visible_on_all_workspaces` has no Windows implementation to my knowledge [U]. Snap layouts treat the PiP window like any top-level. Users can override any window with **PowerToys Always On Top** (https://learn.microsoft.com/en-us/windows/powertoys/always-on-top). [V/U as marked]

### 4. Cross-cutting: what a browser needs per platform, and extension APIs

| Platform | Needed to make web content always-on-top | Who can request | User override |
|---|---|---|---|
| Windows | `HWND_TOPMOST` on the HWND | any app | PowerToys, 3rd-party |
| macOS | `level=.floating` (+ `canJoinAllSpaces`, `fullScreenAuxiliary` for fullscreen Spaces) | any app | 3rd-party only |
| Linux X11 / XWayland | `_NET_WM_STATE_ABOVE` | any client (WM may veto; labwc gates it) | WM menu |
| GNOME Wayland | nothing available to clients | nobody | Alt+Space menu, extensions |
| KDE Wayland | `xx-pip-v1` (6.5+, env-gated; Firefox media PiP only) or user window rule (tag/title/class) | Firefox; Chrome only via rules | Rules, titlebar menu |
| wlroots WMs | user config (float/sticky/pin), 1.12+/tag criteria | nobody | Config |

* **Chrome extensions**: `chrome.windows.Window.alwaysOnTop: boolean — Whether the window is set to be always on top` is a read-only property; `windows.create()` accepts `focused,height,incognito,left,setSelfAsOpener,state,tabId,top,type,url,width` and `update()` `drawAttention,focused,height,left,state,top,width` — **no alwaysOnTop**. https://developer.chrome.com/docs/extensions/reference/api/windows [V]
* **W3C WebExtensions CG issue #443 "Always on Top window"** (hanguokai, 2023-08-22): open, label "opposed: safari"; references crbug 933215, 822425 and WICG document-picture-in-picture #27/#88. https://github.com/w3c/webextensions/issues/443 [V]
* **Firefox**: `window.open(url, name, "alwaysontop")` exists but is **chrome-privileged only** ("tests ensure web content cannot request alwaysOnTop windows"), Windows-only implementation via `WS_EX_TOPMOST` (bug 1519893, Firefox 66); on GTK it maps to `gtk_window_set_keep_above` (X11 only). https://bugzilla.mozilla.org/show_bug.cgi?id=1519893 [V]

### 5. Verification recipe for this machine (GNOME 50 Wayland)

1. **Confirm Chrome is native Wayland**: `pgrep -af ozone-platform | grep -o -- '--ozone-platform=[a-z]*' | sort -u` → currently prints `--ozone-platform=wayland`; `xlsclients` prints nothing (no X11 clients). [L]
2. **Confirm what Mutter advertises** (no `wayland-info` installed): `strings /usr/lib64/libmutter-18.so.0 | grep -E '^(xdg_toplevel_tag|xx_pip|ext_pip|zwlr_layer)'` → only `xdg_toplevel_tag_manager_v1`. Or `sudo dnf install wayland-utils && wayland-info | grep -E 'toplevel_tag|pip'`.
3. **Open a Document PiP window**: in any page's DevTools console (must be inside a user gesture):
   ```js
   document.body.addEventListener('click', async () => {
     const w = await documentPictureInPicture.requestWindow({width: 420, height: 300});
     w.document.body.innerHTML = '<h1 style="font:20px sans-serif">Marcade PiP test</h1>';
   }, {once: true});
   ```
   then click the page. For video PiP: right-click a `<video>` twice → "Picture in picture".
4. **Inspect the window from Looking Glass**: Alt+F2 → `lg` → Evaluator tab:
   ```js
   global.get_window_actors().map(a => a.meta_window)
     .filter(w => /chrome|chromium|brave|firefox/i.test(w.get_wm_class() || ''))
     .map(w => `${w.get_wm_class()} | "${w.title}" | above=${w.is_above()} | sticky=${w.is_on_all_workspaces()} | type=${w.get_window_type()} | client=${w.get_client_type()} | tag=${w.get_tag()}`)
     .join('\n')
   ```
   Expect `above=false`, `tag=null` for Chrome PiP (Wayland client type = 1). (`gdbus … org.gnome.Shell.Eval` returns `(false, '')` here because unsafe mode is off.)
5. **Behavioural check**: click another window; the PiP window drops behind it.
6. **Protocol trace**: `flatpak run --env=WAYLAND_DEBUG=1 com.google.Chrome 2>&1 | grep -E 'xdg_toplevel_tag|xx_pip|set_title|set_app_id'` — only `set_app_id("google-chrome")`/`set_title` lines will appear, never a tag or pip request.
7. **Workarounds to try**: (a) focus the PiP window, Alt+Space → "Always on Top" (bind `toggle-above` in Settings → Keyboard for one-key toggling); (b) install "PiP on top" (video PiP only) or "GNOME Window Rules" (regex, catches Document PiP); (c) PaperWM → Winprops: add `Google-chrome` + title regex, `scratch_layer` on; (d) `flatpak run com.google.Chrome --ozone-platform=x11` → XWayland → `_NET_WM_STATE_ABOVE` (verify in lg: `client=0`, `above=true`).

---

## (d) Open questions

1. Will `xx-pip-v1` be accepted upstream (MR !132 is 4½ years old, last touched 2026-08-18) and, if so, will Mutter implement it? GNOME's stated position is "open to a proposal that does not break security assumptions"; issue #1258 is untouched since 2023.
2. Will Chromium add `xx-pip-v1` / `xdg_toplevel_tag` in Ozone/Wayland? No code, no BUILD target, and crbug 374244479 suggests removing z-order on Wayland instead. (issues.chromium.org is login-walled; not read.)
3. Will Firefox extend xx-pip to Document PiP (`PiPType::DocumentPiP` exists, but the Wayland pip path is Media-only)?
4. Hyprland `xdgTag:` matcher and KDE plasma-shell client gating were not verified (wiki blocked / not read).
5. Exact Chrome Document PiP window title and wm_class on Wayland (needed for extension/PaperWM rules) — check with the Looking Glass snippet.
6. Windows: does Chromium implement `visible_on_all_workspaces` on Windows (virtual desktop pinning)? Not checked.
7. macOS: whether Chrome intends to add `FullScreenAuxiliary` for PiP (crbug 1205662, not readable without login).

---

## (e) Sources

Wayland protocols / compositors
- https://wayland.app/protocols/xdg-toplevel-tag-v1 — spec (staging, v1)
- https://gitlab.freedesktop.org/wayland/wayland-protocols/-/merge_requests/238 — toplevel-tag upstream MR
- https://www.phoronix.com/news/Wayland-Protocols-1.43 — wayland-protocols 1.43 adds toplevel tag
- https://gitlab.freedesktop.org/wayland/wayland-protocols/-/merge_requests/132 — xdg-pip / xx-pip-v1 (open, 2021-12-22 → 2026-08-18)
- https://gitlab.gnome.org/GNOME/mutter/-/merge_requests/4043 — Mutter toplevel tag (merged 2025-04-29, GNOME 49)
- https://gitlab.gnome.org/GNOME/mutter/-/issues/1258 — Mutter: Firefox PiP not always on top (open)
- https://invent.kde.org/plasma/kwin/-/merge_requests/6444 — KWin toplevel tag (merged 2025-04-28, 6.4)
- https://invent.kde.org/plasma/kwin/-/merge_requests/3612 — KWin xx-pip-v1 (merged 2025-06-12, 6.5)
- https://blogs.kde.org/2025/06/14/this-week-in-plasma-wayland-pip-and-accessibility/
- https://discuss.kde.org/t/picture-in-picture-don-t-work-in-full-screen-mode-with-kwin-wayland-support-xx-pip-v1-1/46073
- https://docs.kde.org/stable_kf6/en/kwin/kcontrol/windowspecific/index.html — KWin window rules
- https://invent.kde.org/plasma/kwin/-/raw/master/src/rules.cpp , …/src/kcms/rules/rulesmodel.cpp — `matchTag`, "Window tag"
- https://github.com/joelkurian/kwin-pip ; https://medium.com/@80h3m14n/pip-always-on-top-on-kde-e79061a881f4
- https://github.com/swaywm/sway/pull/8802 ; https://github.com/swaywm/sway/releases/tag/1.12
- https://github.com/hyprwm/Hyprland/tree/main/src/protocols (XDGTag.cpp) ; https://github.com/hyprwm/Hyprland/issues/2943 , /issues/2942 , /issues/3331
- https://labwc.github.io/labwc-config.5.html ; https://man.archlinux.org/man/riverctl.1
- https://github.com/pop-os/cosmic-epoch/issues/2895 ; https://github.com/pop-os/cosmic-epoch/issues/1302 ; https://github.com/pop-os/cosmic-comp/issues/2802
- https://github.com/WayfireWM/wayfire/issues/1306

Firefox
- https://bugzilla.mozilla.org/show_bug.cgi?id=1536747 (fixed FF71: WM menu on right-click; "gdk_window_set_keep_above() is no-op on Wayland")
- https://bugzilla.mozilla.org/show_bug.cgi?id=1621261 (wayland-pip meta, NEW)
- https://bugzilla.mozilla.org/show_bug.cgi?id=1970372 (xx-pip-v1, FF141)
- https://bugzilla.mozilla.org/show_bug.cgi?id=1702854 , 1739604 , 1745656 , 1850697
- https://bugzilla.mozilla.org/show_bug.cgi?id=1519893 (chrome-only `alwaysontop`, FF66)
- https://github.com/mozilla-firefox/firefox/blob/main/widget/gtk/nsWindow.cpp , …/nsWindowWayland.cpp , …/modules/libpref/init/StaticPrefList.yaml (`widget.wayland.experimental.pip.enabled`)
- https://mastransky.wordpress.com/2023/12/20/mozilla-ships-firefox-121-0-with-wayland-enabled/

Chromium
- https://github.com/chromium/chromium/blob/main/ui/ozone/platform/wayland/host/wayland_toplevel_window.cc (SetZOrderLevel no-op, crbug 374244479)
- https://github.com/chromium/chromium/blob/main/ui/ozone/platform/x11/x11_window.cc (`_NET_WM_STATE_ABOVE`)
- https://github.com/chromium/chromium/blob/main/ui/views/win/hwnd_message_handler.cc (`HWND_TOPMOST`)
- https://github.com/chromium/chromium/blob/main/ui/views/widget/desktop_aura/desktop_window_tree_host_win.cc
- https://github.com/chromium/chromium/blob/main/ui/views/widget/native_widget_mac.mm (`CGWindowLevelForZOrderLevel`)
- https://github.com/chromium/chromium/blob/main/components/remote_cocoa/app_shim/native_widget_ns_window_bridge.mm
- https://github.com/chromium/chromium/blob/main/chrome/browser/ui/views/overlay/video_overlay_window_views.cc
- https://github.com/chromium/chromium/blob/main/chrome/browser/ui/views/frame/browser_widget.cc (Document PiP params)
- https://github.com/chromium/chromium/blob/main/chrome/browser/picture_in_picture/picture_in_picture_window_manager.cc
- https://github.com/chromium/chromium/blob/main/third_party/wayland-protocols/BUILD.gn
- https://bugs.chromium.org/p/chromium/issues/detail?id=1151640 ; https://issues.chromium.org/issues/40285423 (login-walled)
- https://www.phoronix.com/news/Chrome-Auto-Ozone-Platform ; https://www.omgubuntu.co.uk/2025/08/chrome-140-wayland-auto-detection-linux
- https://github.com/GoogleChromeLabs/picture-in-picture-chrome-extension/issues/57
- https://developer.chrome.com/docs/extensions/reference/api/windows
- https://github.com/w3c/webextensions/issues/443

GNOME extensions / PaperWM
- https://extensions.gnome.org/extension/4691/pip-on-top/ ; https://github.com/Rafostar/gnome-shell-extension-pip-on-top
- https://github.com/Stensel8/gnome-shell-extension-pip-on-top-patch
- https://extensions.gnome.org/extension/5306/firefox-pip-always-on-top/ ; https://extensions.gnome.org/extension/8692/in-picture/
- https://github.com/graham00/gnome-shell-extension-gnome-window-rules
- https://discussion.fedoraproject.org/t/gnome-remember-always-on-top-settings-for-firefoxs-picture-in-picture/128167
- Local: `/home/t/.local/share/gnome-shell/extensions/paperwm@paperwm.github.com/scratch.js`, `settings.js` (winprops, `scratch_layer`)

macOS / Windows
- https://developer.apple.com/documentation/appkit/nswindow/level-swift.struct
- https://developer.apple.com/documentation/appkit/nswindow/collectionbehavior-swift.struct/canjoinallspaces
- https://developer.apple.com/documentation/appkit/nswindow/collectionbehavior-swift.struct/fullscreenauxiliary
- https://developer.apple.com/documentation/avkit/avpictureinpicturecontroller
- https://lapcatsoftware.com/articles/2026/3/9.html (Tahoe PiP min size) ; https://eshop.macsales.com/blog/96567-how-to-use-the-new-video-viewer-in-safari-on-macos-sequoia/
- https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setwindowpos
- https://learn.microsoft.com/en-us/windows/powertoys/always-on-top
- https://blogs.windows.com/msedgedev/2025/06/06/debuting-new-enhanced-controls-for-picture-in-picture-in-microsoft-edge/
- https://www.kevinthetechguy.ca/p/quick-tip-every-major-browser-forces

Local evidence (this machine, 2026-09-26): `gnome-shell --version` = 50.4; `strings /usr/lib64/libmutter-18.so.0`; `flatpak info --show-permissions` for com.google.Chrome / org.mozilla.firefox / com.brave.Browser; `strings` of the Flatpak Chrome/Brave/Firefox binaries; `pgrep -af ozone-platform`; `gsettings get org.gnome.desktop.wm.keybindings …`; `gdbus … org.gnome.Shell.Eval`.
