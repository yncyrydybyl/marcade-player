# ADR 0027 — An app is a space; its rooms are found by role

Status: Accepted (2026-12-25). Spec §3.

## Decision

1. An **app space** (owned by the **publisher**) holds `store.marcade.app` and links
   rooms. Every room carries `store.marcade.room_role`
   `{app, role, audience?, access}`; clients find rooms **by role, never by name**.
2. Roles follow the WG hackathon diagram: `app` (catalog entry: description,
   screenshots, try-it widget), `updates`, `reviews`, `support`, `content`
   (app-specific / user-generated). Unlike the diagram, the metadata
   (`store.marcade.app`) is state of the **space**, not of the `#app` room: one join
   less, and the space is the app's identity.
3. `access` is `public` | `restricted` (audience: join rule `restricted` on an audience
   space, or invite) | `paid` (invite-only, membership managed by the store bot).
4. Several rooms may share a role, told apart by `audience`
   (e.g. `reviews` for `teachers` and for `pupils`; `updates` free and `paid`).
   Audiences are declared in the app space: `store.marcade.audience`, key = audience id.
5. **Directory spaces** (owned by a **curator** / store) link app spaces. Claims about an
   app by someone else (trust level, section, price, plans) live in the directory as
   `store.marcade.listing`, key = app space id — never in the app space.

## Consequences

- One app space can sit in many directories (multi-parent spaces = decentralisation).
- Diagram: `docs/store/store-model.svg`.
