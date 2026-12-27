# Marcade 2.0 — UX concepts

Status: draft concept, 2026-12-25. Not a spec: what here changes behaviour becomes an ADR
or an *Amendment* first (ADR 0013); the list is in §13. Words follow `CONTEXT.md`; new
words are marked *(new)* and listed in §12.
Grounded in ADR 0012, 0016–0031, `docs/v2/RELEASE-PLAN.md`, `OPEN-QUESTIONS.md`,
`docs/store/SPEC.md`, and the Widgets WG clinic of 2026-12-22.

Wireframes (low-fi, 390×844 phone / 1280×800 desktop):

| File | Shows |
|---|---|
| [`home-desktop.svg`](./home-desktop.svg) | Home, desktop: circles, tile popover, updates column |
| [`home-phone.svg`](./home-phone.svg) | Home, phone |
| [`app-page-phone.svg`](./app-page-phone.svg) | App page from a store link (`/a/<appId>`), install, subscribe, reviews |
| [`room-selector-desktop.svg`](./room-selector-desktop.svg) | Install sheet = target chooser + room selector |
| [`link-open-strip.svg`](./link-open-strip.svg) | App link → sign-in → verify → app, phone (SSO) and desktop (QR) |
| [`consent-prompts.svg`](./consent-prompts.svg) | Three consent cases: room app, personal app, undeclared request |
| [`room-page-spaces.svg`](./room-page-spaces.svg) | Room page (`/r/<room>`) under Q1 options A, B, E |
| [`play-without-account.svg`](./play-without-account.svg) | Invite link → name → Play; save later; host "Invite people" (ADR 0035 amendment 2) |

## 1. Principles

1. **The app first, the shell second.** Every entry point ends in a running app or an
   install button. Chrome, sign-in and sync wait behind it (ADR 0022).
2. **Paint from the snapshot, never from the network.** Home, room selector and link
   splash render from IndexedDB (Room Index, catalog index) and update in place. A
   spinner where a snapshot exists is a bug.
3. **Say who sees it.** Every install and every consent line states its audience:
   *only you* or *everyone in <room>*. This is the one fact users get wrong (ADR 0017).
4. **One selector, one sheet.** Rooms are picked in one component (ADR 0020); installs go
   through one sheet (ADR 0018). No second way to do either.
5. **Keyboard on desktop, thumb on phone, same model.** Facets are tokens on desktop and
   chips on phone; nothing exists on one form factor only, except QR vs SSO first.
6. **Ask once, in words.** Consent is grouped into sentences, asked at install or first
   open, and skipped when trust is already established (§7).

## 2. Information architecture

```
marcade.app
├── Home  /                          search (apps · rooms · store) + filter [Sections | All apps]
│   ├── Just me   (Mine)             personal apps: account + built-in          → open (pick room)
│   ├── Shared    (Rooms)            room apps, per App, grouped by space       → open (pick place)
│   ├── Store                        catalog tiles (native) + "Browse store"    → app page
│   └── Updates   (desktop column)   releases of subscribed apps, invites       → app page
├── App page  /a/<appId>             one App: install, try, subscribe, reviews  → install sheet
├── Room page /r/<room>              apps here + "Add app" + personal apps for this room
├── Running app /r/<room>/<widget>   full screen, thin bar (app · room · switch · + · back)
├── Store widget                     full screen, outside a room; sends io.marcade.install
└── Overlays: install sheet (target + room selector) · consent · sign-in/unlock · settings
```

- Top level is Home and the running app (ADR 0024.1). App page and room page are
  *destinations of links and taps*, not tabs: back always returns to where you came from,
  Home if you arrived by link.
- Desktop: Home may stay as a left panel next to the running app (ADR 0024.4); `Ctrl/⌘ K`
  opens the global search from anywhere (apps, rooms, store, commands).
- Phone: no tab bar. Home is a single scroll; a running app hides all chrome except the
  bar.

## 3. Journeys

Budgets in **bold** are set by an ADR; others are proposed (§13).

### J1 — Open marcade.app signed in → my apps → add one

| # | Step | Screen | Target |
|---|---|---|---|
| 1 | Open `marcade.app` | Home from snapshot (index + catalog + installations) | **rows ≤ 300 ms** (0019, index); Home ≤ 300 ms proposed |
| 2 | Scan circles: *Just me*, *Shared* by space, *Store* | Home | — |
| 3 | Tap a tile | Personal app → room selector (pre-selected: last room). Room app in 1 place → runs; in n places → place list | **keystroke ≤ 16 ms** (0019) |
| 4 | Add: a Store tile or search "pdf" | App page | catalog from cache |
| 5 | *Install* | Install sheet: target *Just me* / *A room* / *A whole space* | — |
| 6 | Pick target, confirm | consent for declared capabilities (§7), write installation | — |
| 7 | *Open now* | Running app | — |

### J2 — App link → running app (phone, desktop, home screen)

| # | Step | Screen | Target |
|---|---|---|---|
| 1 | Tap `marcade.app/r/<room>/<widget>` | Splash: app icon + name (catalog snapshot), room name if known | first paint ≤ 300 ms proposed |
| 2a | Warm session | single-room boot (0022.1) → app | **link → iframe ≤ 1.5 s** (0022.3) |
| 2b | Signed out, phone | "To open *<App>*, sign in" → **Sign in with <server from link>** (SSO); QR secondary | cold excluded |
| 2b | Signed out, desktop | QR first (0023.1); QR carries keys → no unlock step | — |
| 3 | After SSO, encrypted room | Unlock: **emoji first**, recovery key second, skip (0023.3) | — |
| 3' | Unencrypted room | no unlock step (0023.4) | — |
| 4 | First open of this app here | consent, usually one tap (§7) | — |
| 5 | App runs; phone shows *Add to home screen* once | Running app | — |
| 6 | Later, from home screen | standalone PWA (0022.2); iOS: "this icon needs its own sign-in" (0022) | **≤ 1.5 s** warm |

Not a member → step 1.5: "Join <room> to open <App>" (or *Request to join*) (0021.3).

### J3 — Store app link → install into a room

| # | Step | Screen | Target |
|---|---|---|---|
| 1 | Tap `marcade.app/a/<appId>` | App page, native, from catalog snapshot; signed out works (L0) | ≤ 300 ms proposed |
| 2 | *Install* (signed out → sign-in inside the link, 0021.2, then back here) | Install sheet | — |
| 3 | Target defaults: *A room*, query empty, recent rooms first, rooms I can't write disabled with reason | Room selector in sheet | **≤ 16 ms/keystroke** |
| 4 | Type 2–4 letters, Enter | consequence line: "Everyone in *Maths 7b* will see it" | — |
| 5 | Confirm → consent (declared caps) → write → *Open now* / *Copy link* | Running app or back | — |

### J4 — Room link → add apps to that room

| # | Step | Screen |
|---|---|---|
| 1 | Tap `marcade.app/r/<room>` | Room page: apps here, *Add app*, personal apps that can run here |
| 2 | Not a member → *Join* / *Request to join* first (0021.3) | Room page, join state |
| 3 | *Add app* | Store filtered to this room: `scope` includes `room`, not installed here; target fixed |
| 4 | Pick → *Add to <room>* | consent → app appears in "Apps here", *Open* |
| 4' | No power level | *Add* replaced by **Use just for me here** (personal app in this room) and *Ask a moderator* (posts a request message) |

### J5 — Store: browse, subscribe, review, pay

| Action | Where | v |
|---|---|---|
| Browse an app | App page; listing from `catalog.json`, upgraded by app space state when signed in (0026) | 2.0 |
| Subscribe | Bell toggle *Get updates* on app page = join app space + public `updates` (0028.1); state from membership | 2.0 |
| See releases | Home *Updates* column/section; tile badge *Update* | 2.0 |
| Review | *Write a review* → stars + text, posted to the public `reviews` room; line "Public, with your Matrix ID" | 2.0 |
| Staged review | Same composer + **Who can see this**: *Only <publisher>* / *<Audience>* / *Public*, *anonymous*; written to Desk room; status chip *Waiting for publisher → Shared with Teachers* | 2.1 |
| Paid plan | App page plan block: *Plus · €2/month* → request in Account room; states *active · renews …*, *payment due (grace)*, *ended* | 2.1 |

## 4. Screen inventory

States: **E** empty · **S** loading-from-snapshot · **X** error · **O** offline.

| Screen | Purpose | Primary action | States |
|---|---|---|---|
| Home | find and open my apps | open a tile | E: no installs → Store row grows, "Start with…" 3 picks. S: tiles from snapshot, quiet *updating* dot in search field. X: catalog unreachable → Store row from last cache with date; index error → "Rooms couldn't load · Retry", circles from snapshot stay. O: banner *Offline · last known*; install/remove disabled with reason |
| App page | decide about one App | **Install** (or **Open** if installed, with *in 3 rooms*) | E: n/a. S: catalog fields at once; reviews/updates/plans fill in from app space. X: unknown id → "No app *<id>* in your stores" + search; two publishers claim the id → chooser (0026.3). O: install disabled, *Try it* disabled |
| Install sheet | choose where | **Install** (label names target: *Add to Maths 7b*) | E: no room I can install in → *Just me* preselected + note. S: index snapshot, `canInstall` re-checked live before write. X: write failed (PL changed) → row turns disabled with reason, sheet stays. O: disabled |
| Room selector | pick room(s) | Enter / tap | E: no match → "No room matches · clear `in:`" (offers dropping the last facet). S: snapshot rows + *updating*. X: index missing → live list streams in, no blank. O: works (read-only) |
| Room page | apps of one room | **Add app** | E: "No apps here yet" + 3 suggested (space shelf / store). S: from index row (`appIds`). X: room unknown/forbidden → join / knock / "not visible to you". O: list only |
| Running app | use the app | — (the app) | S: splash with icon until iframe ready. X: widget failed to load → *Reload*, *Open in browser tab* (if allowed), *Report*. O: "Waiting for connection", iframe kept |
| Store widget | browse whole catalog | *Add* → install intent | S: cached by SW. X: falls back to native Store tiles |
| Sign-in / unlock | get a session for this link | SSO (phone) / QR (desktop) | carries the destination ("to open *<App>*") throughout. X: per ADR 0012 |
| Consent | grant capabilities | **Allow** | see §7 |
| Settings · Apps & permissions | revoke, review grants, stores, home-screen apps | — | E: "No apps have permissions yet" |

## 5. Room selector (ADR 0020, interaction spec)

**Layout.** Input on top (tokens + text), facet chips under it (phone: always visible,
horizontally scrolled; desktop: shown while input empty or after `Tab`), virtualised list,
footer with the consequence line and the confirm button (install mode only).

**Row.** avatar · name · space breadcrumb · badges: 🔒 encrypted, DM, members, icons of
apps already there (max 3 + n) · right: state (*already has it*, *needs moderator*).

**Keyboard.**

| Key | Does |
|---|---|
| type | filters; `in:` `has:` autocomplete their values (spaces, apps) inline |
| `↑` `↓` / `PgUp` `PgDn` / `Home` `End` | move highlight (skips group headers, not disabled rows: they explain themselves) |
| `Enter` | pick highlighted (install mode: confirm if exactly one target) |
| `Space` on a row *(proposed)* | toggle multi-select in install mode; footer shows *Add to 3 rooms* |
| `Tab` / `Shift Tab` | cycle facet suggestions; `Enter` on one inserts the token |
| `Backspace` on empty input | removes the last token (then edits it) |
| `Esc` | clears text → clears tokens → closes (three presses max) |
| `Ctrl/⌘ K` | opens selector in *open room* mode from anywhere |

**Facets.** `in:<space>`, `dm`, `group`, `space`, `encrypted`, `has:<app>`, `can:install`
(ADR 0020.2). Install mode does *not* preset `can:install`: rooms I can't write stay in
place, disabled with the reason (0020.4), so nobody wonders why a room is missing; typing
`can:install` hides them. Proposed: `-has:<app>` (negation) and `recent` (active in 7 days).

**Ranking** (ADR 0020.3, refined, proposed): exact name/alias > prefix of a word >
fuzzy; within a tier: *context room* (the room I came from / am in) > recent activity >
members. Empty query: context room, then the last 5 rooms I installed into or opened,
then by activity. Rooms that already have the app sink to the end of their group in
install mode. Group headers = spaces (0020.3); a room in two spaces shows under the
first match of `in:` or else its most active space, with a "+1 space" hint.

**Disabled rows** stay visible with the reason (0020.4); `Enter` on one shows the
alternative: *Use just for me here* / *Ask a moderator*.

## 6. Install sheet = target chooser (ADR 0018.2)

One sheet, three targets as a segmented control on top, the selector beneath:

| Target | Shown when | Consequence line | Writes |
|---|---|---|---|
| **Just me** | App `scope` has `user` (SPEC §4) or unknown | "Only you see it. It opens in the room you choose each time." | account data `m.widgets` |
| **A room** | `scope` has `room` | "Everyone in *<room>* will see it." | room widget state (legacy, 0015) |
| **A whole space** | `scope` has `room` or `space` and I can write the space | per Q1 (§11): "*<space>* members will see it in the space" (A) / "…in every room of *<space>*" (B, D) / "suggested to each room" (E) | space widget state |

- **Default target** is decided by context, not remembered globally: came from a room
  link → that room, locked; app is personal-only → *Just me*; otherwise *A room* with the
  context room highlighted.
- The App's declared capabilities are shown *in* the sheet as one line ("Will ask to read
  and post messages") with a disclosure; confirming the install grants them for me
  (§7), so the installer is not asked twice.
- After writing: toast *Added to Maths 7b · Open · Copy link · Undo* (undo = remove the
  state event within 10 s).
- Installing an App that is already in the target → the row says so and the button
  becomes *Open there*.

## 7. Consent and permissions

Goal (WG clinic): fewer, clearer prompts. Model: **declared → granted at install → asked
only for the rest.**

1. **Declared capabilities.** The App's catalog/`m.app` entry lists the capabilities it
   needs (*proposed field*; today only the runtime request exists). Shown on the app page
   and in the install sheet as sentences, grouped:
   *Read messages in <room>* · *Post as you in <room>* · *Save its own data in <room>* ·
   *Talk to your other devices* · *See who is in <room>* · *Upload files*.
2. **Trust tiers** decide the default, shown as one line above the list:

   | Tier | Source of trust | Default |
   |---|---|---|
   | First-party | Marcade config prefix (store widget, built-ins, 0017.4) | auto-grant, no prompt |
   | Distributed by the room | installed by someone with PL ≥ install level in this room/space, and caps ⊆ declared | one-tap card *Added by @alice (moderator)* — **Allow** |
   | Listed by a trusted store | curator listing `trust_level` (0027.5), domain matches `source` | one-tap card *Listed by marcade.store* |
   | Unknown | unlisted origin, `mxc:`/`matrix:` source without listing | full card, each group a checkbox, nothing pre-ticked for sensitive groups |

3. **Auto-deny, never asked:** widget-state writes for personal apps (0017.6); for any
   app, capabilities outside the declared set when the App is listed (logged, visible in
   Settings).
4. **Undeclared runtime requests** (unknown apps, or a listed app asking for more): an
   inline bar at the top of the app, not a modal — *Sorting Socks also wants to talk to
   your other devices* **Allow once** / **Always** / **Deny**; the app keeps running.
5. **Scope of a grant.** Room app: per (App, room). Personal app: per App, applies in any
   room the user picks, and the room name is in every prompt ("…in *Maths 7b*").
6. **Settings · Apps & permissions** lists grants by App, then place; revoke restarts
   the app.
7. Storage: account apps use `de.datanauten.user_account_widgets` (0017.4); room-app
   grants need a home too (underspecified, §14).

## 8. App page (store link, Store tile)

Top to bottom (wireframe `app-page-phone.svg`):

1. Bar: back (to referrer or Home) · store name · share.
2. Identity: icon, name, **publisher**, curator chip (*Listed by marcade.store · reviewed*);
   when two app spaces claim the id: *Also: "Sorting Socks" by Other Ltd* (0026.3).
3. Rating ★ 4.3 (28) for the audience I belong to, else public (0030.5).
4. **Install** (primary) · **Try it** (runs the try-it widget from the `app` room, nothing
   written) · **Get updates** bell (subscribe = join, 0028).
   Installed → **Open** primary, *in 3 rooms · Just me* under it, *Install elsewhere*.
5. *Works as*: chips from `scope` — *In a room*, *Just for me*.
6. *Will ask to*: declared capabilities as sentences (§7).
7. Screenshots, summary, description (markdown).
8. Updates: last 3 releases from `updates` room (version, date, first changelog line).
9. Reviews: aggregate, 3 latest, **Write a review**.
10. v2.1 Plans: *Free* / *Plus €2/month* with state chip; *Manage* opens Account room
    request flow.
11. Details: source (`https:` / `mxc:` / `matrix:` room — "updates via room"), version,
    licence, links, support room.

Native, not the store widget: an app page is a link target and must paint from snapshot in
≤ 300 ms; the store widget stays the *browse everything* surface (§13: 0018 amendment).

## 9. Running app and form factors

- Thin bar (0024.4): back · icon + app name · room name (tap → room selector for personal
  apps; place list for room apps) · **+** · overflow (share link, add to home screen,
  permissions, reload).
- **Display context** (WG clinic): Marcade tells the widget where it is shown —
  `fullscreen` (default), `sidebar` (desktop split), `homescreen` (PWA standalone),
  later `timeline`. Proposed via a widget URL template variable plus a host message on
  change.
- **Input apps** (WG clinic: "+ menu next to the composer"): Marcade has no composer.
  The **+** in the bar is the equivalent: *Post with…* lists personal apps that can send
  into this room (PDF signer, poll maker, sticker). It runs as a sheet over the current
  app with display context `input`, posts, closes. An input widget is a personal app with
  a short life (0017.2).
- Desktop split *(proposed)*: pin a second app as `sidebar` (e.g. chat-ish app + board).

## 10. Mobile vs desktop

| Concern | Phone | Desktop |
|---|---|---|
| Sign-in first offer | SSO, server from link | QR (keys included → no unlock) |
| Home | one column; circles as horizontal rows; *Updates* as a section | grid; *Updates* as right column; may persist as left panel beside an app |
| Room selector | full-height sheet, chips visible, keyboard opens on tap only | centred overlay, tokens, keyboard hints in footer |
| Tile secondary action | long-press → sheet | hover `⋯` / right-click → popover |
| Running app | full bleed, bar collapses on scroll | bar + optional Home panel + optional sidebar |
| Home screen | *Add to home screen* per app link (0022.2); iOS own sign-in note | install as app (same manifest), lower priority |
| Consent | bottom sheet | modal card centred on the app |
| Global search | search field at top of Home | `Ctrl/⌘ K` everywhere |

## 11. Spaces (Q1, undecided) — how the UI reads under each option

Wireframe `room-page-spaces.svg`. Home is the same in all options: *Shared* groups by
space; a space's own installations sit in its group header row.

| Option | Room page of a child room | Install sheet *A whole space* line | Home tile places |
|---|---|---|---|
| A. Space only | nothing from the space; link *2 apps in Class 7b →* | "Members see it in *Class 7b*" | "in Class 7b" |
| B. Shown in children, runs in space | rows *Timetable · from Class 7b*, open runs against the space room; disabled if not a space member | "Every room in *Class 7b* shows it; data lives in the space" | "in Class 7b (12 rooms)" |
| E. Space shelf | row *Suggested by Class 7b* with **+ Add** per app (one click, writes into this room) | "Suggested to every room in *Class 7b*" | suggestions not counted as installs |

C (template per child) and D (fan-out) are not drawn: C reads like B with per-room data
and has the consent problem in its UI (no one in the child agreed); D reads like n
ordinary installs and needs a progress/partial-failure view ("Added to 9 of 12 rooms ·
3 need moderator"). Concept preference matches the leaning: **A + E** is the simplest UI
that is honest about where data lives.

## 12. Naming proposals

The circles are named by *distance*; users decide by *audience*. Proposal (UI strings
only; CONTEXT terms stay until amended):

| ADR 0016 | Proposed UI | Rationale |
|---|---|---|
| Mine | **Just me** | "Mine" also fits apps I installed in my rooms. *Just me* states the privacy fact (only I see the app) and reuses the install-target wording. |
| Rooms | **Shared** | Says why it differs from *Just me*; covers spaces, which "Rooms" doesn't. Subtitle "in rooms and spaces". |
| Store | **Store** | Fine; one word, matches marcade.store. |
| All apps | **All** | Filter label next to *Sections*; shorter. |

New words *(proposed for CONTEXT.md)*: **App page** (native page of one App), **Room page**
(apps of one room), **Install sheet** (target chooser + selector), **Context room** (the
room an action starts from), **Declared capabilities**, **Display context**, **Input app**,
**Space shelf** (if Q1 = E).

## 13. Proposed ADR work (titles only)

| ADR | Title | One line |
|---|---|---|
| 0016 amd | UI names for circles | *Just me / Shared / Store / All* as UI strings. |
| 0018 amd | Native app page; store widget only for browsing | `/a/<appId>` and Store tiles render natively from catalog + app space. |
| 0018 amd | Install sheet defaults and undo | Context-derived default target, consequence line, 10 s undo, multi-target. |
| 0020 amd | Selector keys and ranking refinements | `Space` multi-select, `Backspace`/`Esc` semantics, context-room boost, `-has:`, `recent`. |
| 0021 amd | Room page without power | *Use just for me here* and *Ask a moderator* when `canInstall` is false. |
| 0021 amd | Link for a personal app in a room | e.g. `/r/<room>/~<accountWidgetId>`; today's shape only addresses room widgets. |
| 0021 amd | Ambiguous app ids in links | `/a/<appId>` resolves to a chooser when two app spaces claim it; `/a/!space:server` form. |
| 0022 amd | Link splash and Home paint budget | Splash from catalog snapshot; Home/app page ≤ 300 ms from snapshot. |
| 0023 amd | Destination-aware sign-in | Sign-in and unlock name the App and room they lead to. |
| 0024 amd | Home Updates, ⌘K, tile badges | Updates column/section, global search, *Update* badges. |
| new | Consent policy: declared capabilities and trust tiers | §7; where room-app grants are stored. |
| new | Display context for widgets | `fullscreen/sidebar/homescreen/input`, towards a WG proposal. |
| new | Input apps from the **+** menu | Personal apps as short-lived input sheets posting into the room. |
| 0030 amd | Review composer states | Visibility picker and status chips for staged reviews (2.1). |

## 14. Contradictions and gaps found

> Resolved 2026-12-25: `catalog.json` and the native app page (0018 amd.), identity
> (0016 amd.), ambiguous and personal links (0021 amd.), S1/S3 (0030), consent storage and
> declared capabilities (0033), input apps and composer (0034). Still open: Q1-dependent
> wording in 0020.4/0024.2, and the Home budget (0022 amendment pending).

- **`apps.json` vs `catalog.json`.** ADR 0018.4 and CONTEXT *Store* say `apps.json`;
  ADR 0026 and SPEC say `catalog.json`. Supersede one.
- **Two notions of App identity.** 0016.2 = URL prefix match; 0026.3 = app space room id.
  `mxc:`/`matrix:` sources have no URL prefix; dedup on Home needs one rule.
- **`/a/<appId>` uses the label**, which 0026.3 says may collide.
- **Store UI owner.** 0018.1 "browsing is the store widget" vs 0026 Marcade reading
  catalog and spaces natively and 0024.2 a Store row on Home: who renders an app page is
  unspecified.
- **0030 Consequences** calls review authenticity "open question S3"; SPEC §10 numbers it
  S1 (S3 is Desk per publisher/app).
- **0020.4 "the whole space"** and 0024.2 "grouped by space" presume an answer to Q1.
- **No link for a personal app in a room**; 0021's widget link addresses room state only.
- **Consent storage for room apps** is unspecified (0017.4 covers account apps only).
- **Declared capabilities** are not in `m.app` (SPEC §4); without them every prompt is a
  runtime prompt.
- **Input widgets need a composer**; ADR 0024's shell has none.
- **No Home/app-page budget**: only the index (0019) and link (0022) have numbers.
- **"Three circles"** (0016 title) vs four filters in 0024.2 (*All apps*); fine, but name
  it a filter, not a circle.

## 15. Playing without an account (ADR 0035 amendment 2)

Wireframe `play-without-account.svg`. The link is the invitation; the only question is a
name. Row A: invite link → "What should everyone call you?" (rolled name, 🎲) → **Play** →
"Getting you in…" → the app, with a name chip in the top bar; "Save this account" is offered
once after playing, and always in the chip menu. Row B: the host's one primary button is
**Invite people** (room anyone can join, app added, share sheet with link and QR); in a room
on another server it explains the limit first and offers "Play here with anyone instead".
The word "guest" never appears in the UI.
