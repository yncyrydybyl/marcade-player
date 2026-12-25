# Matrix app listings — draft 0.2 (Marcade reference implementation)

Status: draft, 2026-12-25. Decisions: ADR 0026–0031. Origin: Widgets WG "Discovery &
Distribution" (Matrix Conference 2026, Malmö), the WG diagram *Matrix Mini-App – Room / Space
Structure and Metadata* (hackathon, Copenhagen, 2026-10-23),
`marcade-on-matrix/CONCEPT.md` and its demo `#marcade:blackpony.club`.
Event types are unstable (`store.marcade.*`); the intended stable name is given for each.

## 1. Actors

| Actor | Owns | Example |
|---|---|---|
| **Publisher** | the app space and its rooms; a publisher bot | Datanauten for *Sorting Socks* |
| **Curator / store** | directory spaces, listings (claims), `catalog.json`; a store bot (payments, access) | marcade.store |
| **Audience** | a group defined by a publisher (space membership or invite) | Teachers, Pupils |
| **User** | Account room data they may write, reviews, memberships | anyone |

## 2. Layers (a client may implement any prefix)

| Level | What a client does | Needs |
|---|---|---|
| L0 Browse | read `catalog.json` | HTTP only |
| L1 Discover | walk directory spaces (`/hierarchy`), read app spaces | Matrix session |
| L2 Follow | read app space + `updates` room without joining (ADR 0028 amd.) | peek or guest read |
| L3 Review | post a review | membership in a reviews or Desk room |
| L4 Shop | account, paid rooms, wallet | a store bot (store-specific) |

## 3. Spaces and rooms

```
Directory space  (curator)            store.marcade.directory  {kind: store|category|collection, name}
│  m.space.child → app space          store.marcade.listing    key=<app space id> {trust_level, section, plans[]}
│
App space  (publisher)                store.marcade.app        key=""  (§4)
│                                     store.marcade.audience   key=<audience id> {name, join: {kind: space|invite|paid, space?}}
├── App                   role=app         access=public       catalog entry: description, screenshots, try-it widget
├── Updates               role=updates     access=public       releases (§5)
├── Updates · Plus        role=updates     access=paid         paid releases/content
├── Reviews               role=reviews     access=public
├── Reviews · Teachers    role=reviews     access=restricted   audience=teachers
├── Reviews · Pupils      role=reviews     access=restricted   audience=pupils
├── Support               role=support
└── Content               role=content                         app-specific / user-generated content
```

Difference to the WG diagram: there the metadata is state of the `#app` room; here it is state
of the **app space** itself, so reading an app needs one join less and the space is the app's
identity. The `#app` room stays, as the catalog entry people look at.

Every room: `store.marcade.room_role` key="" `{app: <app space id>, role, audience?, access}`.
Stable names: `m.app.directory`, `m.app.listing`, `m.app`, `m.app.audience`, `m.app.room_role`.

## 4. `store.marcade.app` (→ `m.app`)

```json5
{
  "schema": 1,
  "id": "de.datanauten.sorting-socks",          // label; identity = this space's room id
  "namespace": "de.datanauten.sorting-socks",   // event-type namespace the app writes
  "name": "Sorting Socks", "summary": "…", "description": "… (markdown)",
  "icon": "mxc://…", "screenshots": ["mxc://…"],
  "categories": ["games", "education"], "role": "game",
  "type": "web", "technology": "html",           // WG: web|matrix|native · html|wasm|a2ui
  "scope": ["room", "user"],                     // WG: event|room|space|user|client (ADR 0017: user = personal app)
  "source": { "type": "url", "url": "https://…/sorting-socks/", "version": "1.4.0", "sha256": "…" },
      // type: url | mxc | room (ADR 0032); room → {"type":"room","room":"!…","via":[…]}
  "capabilities": ["org.matrix.msc2762.receive.state_event:de.datanauten.sorting-socks.*"], // declared (ADR 0033)
  "contexts": ["fullscreen", "sidebar"],         // where it can be shown (ADR 0034)
  "feed": "matrix:r/sorting-socks-updates:datanauten.de",  // or an RSS URL (WG)
  "publisher": { "name": "Datanauten", "contact": "@socks-bot:datanauten.de" },
  "license": "…", "links": { "source": "…", "issues": "…" }
}
```

`catalog.json` = `{ schema: 1, store: {name, directory}, apps: [ { app: <the object above>,
space: {room_id, via: [...]}, listing: <curator claims> } ] }`.

## 5. Updates

`store.marcade.release` (→ `m.app.release`), state key = version, in each `updates` room,
and the same object in the release `m.notice`:
`{version, url, sha256?, changelog, date, audience?}`.
Following = reading without joining; it is recorded only in the follower's account data
(ADR 0028 amendment: a shared room would show who uses the app). Paid updates go to each
customer's 1:1 Desk room. The client applies an update by rewriting the installation's
`source`, under the installation's update policy (`auto` | `approve`, ADR 0032). A widget
never rewrites its own state event.

## 6. User rooms (store-specific, L4)

| Room | Members | User writes | Bot writes |
|---|---|---|---|
| Account | user, store bot | `store.marcade.favourites`, `.settings`, `.request` | `.user_room`, `.subscription` (key = app/plan, `grants: [room ids]`), `.wallet`, receipts `.tx` |
| Desk | user, publisher bot | reviews (§7), feedback, support | `.desk` `{user, publisher}`, replies |

Both created by the bot; user PL 0, bot PL 100; no aliases.

## 7. Reviews

```mermaid
sequenceDiagram
  participant U as User
  participant D as Desk room (user ↔ publisher)
  participant B as Publisher bot
  participant A as Reviews · Teachers
  participant P as Reviews (public)
  U->>D: review {rating 4, visibility: audience:teachers}
  B->>B: moderation
  B->>A: repost {promoted_from: D/$ev, author}
  Note over U,P: visibility: public → repost to P; private → stays in D
```

Mixin `store.marcade.review` (→ `m.app.review`):
`{app, rating, version?, audience?, visibility: private|audience:<id>|public, anonymous?, promoted_from?}`.

## 8. Paid access

```mermaid
sequenceDiagram
  participant U as User
  participant AR as Account room
  participant S as Store bot
  participant PR as Updates · Plus
  U->>AR: store.marcade.request {subscribe, app, plan}
  S->>AR: receipt + subscription {status: active, grants: [PR]}
  S->>PR: invite U
  Note over S,PR: lapsed → status past_due → expired → kick
```

## 9. What should become spec (MSC candidates)

| # | Proposal | Why every party needs it |
|---|---|---|
| 1 | `m.app` in app spaces + room roles (+ audiences) | any client/store reads one app the same way |
| 2 | Directories + curator listings | multi-store, trust claims separate from the publisher's |
| 3 | `m.app.release` + updates rooms | update feeds across clients and stores |
| 4 | Review mixin + aggregation rule | portable ratings |
| 5 | `catalog.json` mirror (WG document, not an MSC) | browsing without a session, static hosting |
| 6 | `matrix:` URI for an app (its space) | share links work in every client |
| 7 | `/hierarchy` returning `m.app` as stripped state | browse a directory without joining every app space |
| 8 | Widget capabilities: read a public space; reach the user's Account room | stores as widgets |
| 9 | Typed `source` (`url`/`mxc`/`room`) in MSC4411 content | WG clinic 2026-12-22: room for later sources without deprecating `url` |
| 10 | Display context action (`fullscreen`/`sidebar`/`homescreen`/`input`/`timeline`) | one widget, many surfaces (ADR 0034) |
| 11 | Declared capabilities in `m.app` | grant at install, ask only for the rest (ADR 0033) |

WG stance (2026-12-22): distribution stays out of the core widget spec; #1–#8 are a
separate, later MSC set that only rewrites the widget event.

Not proposed: payments, wallet, plans, review-promotion policy (store-specific, L4).

## 10. Open questions

S1 How is a review promoted without losing authenticity (signed by the user? MSC3757
owner-scoped state?). S2 Can a client read `m.app` of a world-readable space without joining
(peek) on today's Synapse, and over federation? S3 One Desk room per publisher, or per app? S4 Are audiences
defined by the publisher, the store, or both? S5 Paid content beyond updates (paid app
builds: `source` only in the paid room?). S6 Legal: prepaid credit (CONCEPT §6). S7 Who maintains an app passed along as an mxc file
only (the clinic's counterpoint to "90 % can send a file, 1 % can host a URL")?
