# ADR 0026 — Two catalog sources, one model: static JSON and Matrix app spaces

Status: Accepted (2026-12-25). Spec: [`docs/store/SPEC.md`](../store/SPEC.md).
Builds on `marcade-on-matrix/CONCEPT.md` and the WG line "don't rebuild an app store,
make discovery part of the network".

## Decision

1. **Static source** — each configured store publishes **`catalog.json`**. Marcade
   reads it signed out and for fast browsing. Each entry carries the same `app`
   object as the Matrix source, plus `space` (app space room id + `via`).
2. **Matrix source** — signed in, Marcade reads **directory spaces** and **app spaces**
   with its own session (not through the Widget API). The app space's state
   `store.marcade.app` is the source of truth; `catalog.json` is a render of it.
3. Both are merged by **app space room id** (unforgeable); the reverse-DNS `id` is a
   label. Matrix wins on conflict. Two spaces claiming one `id` are both shown, with
   their publisher.
4. Browsing never needs a join: the list comes from `catalog.json` or `/hierarchy`.
   Joining the app space is **subscribing to the app** (ADR 0028).

## Consequences

- A store with no Matrix presence (static JSON only) works; so does a store that is
  only spaces (its `catalog.json` is rendered by a bot or CI).
- The Store circle (ADR 0016) lists apps from every configured source.
