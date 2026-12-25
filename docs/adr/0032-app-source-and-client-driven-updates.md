# ADR 0032 — One typed source; updates are driven by the client

Status: Accepted (2026-12-25). Spec §4, §5. Source: Widget Clinic 2026-12-22 (pad + call).

## Context

Stale widgets (dead URLs, old versions) are the most visible failure in rooms today. The
clinic compared three ways to distribute an app. WG direction (Timo): the widget JSON is
the only bridge between distribution and the room; distribution is an add-on that
rewrites that one event. The first spec defines only the URL source.

| Source | Updates | Trust |
|---|---|---|
| `url` | free (the site redeploys) | the domain |
| `mxc` | a new state event per version | sender or signature |
| `room` (app space, content in mxc) | read changes to the room | the room's admins and moderators |

## Decision

1. `source` is a **typed object**, `{type: "url" | "mxc" | "room", …}`, default `url`.
   Marcade reads and writes all three, but installs from a `url` by default until the WG
   specifies the others. A bare `url` string is read as `{type: "url", url}`.
2. **Pinning** a version needs `sha256` of the bytes: the same mxc URI is not a promise
   of the same bytes.
3. **Only the client updates an installation**, never the widget. A widget is never
   granted a write to its own widget state event, not even "version only".
4. **Update policy per installation** (stored with it): `auto` (follow the source) or
   `approve` (people who may edit room state confirm, and the room sees an "updated to
   x.y" notice). The default is `approve` for `mxc` and `room` sources. `url` sources
   update by themselves; Marcade only shows it when the listing's version changes.
5. Marcade checks for updates against the app's releases (ADR 0028) and shows them on
   Home. Updating = rewriting the installation's `source` (or `url`).

## Consequences

- Installs from `url` behave like today; the `mxc` and `room` paths are ready but behind
  `approve`.
- An admin decides once per room how much change the room accepts.
- MSC candidate: the typed `source` in MSC4411's content (SPEC §9).
