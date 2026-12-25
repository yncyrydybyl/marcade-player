# ADR 0020 — One room selector, keyboard-first, faceted

Status: Accepted (2026-12-25).

## Decision

1. One component picks rooms everywhere: install target, personal-app context,
   "open room". It reads only the Room Index (ADR 0019).
2. Input: free text plus **facet tokens** that autocomplete:
   `in:<space>`, `dm`, `group`, `space`, `encrypted`, `has:<app>`, `can:install`.
   Facets also exist as chips for touch.
3. Ranking: exact/prefix name > recent activity > membership size. Spaces show as
   group headers with their rooms beneath.
4. In install mode, rooms where I lack the power level stay visible but disabled with
   the reason ("needs moderator"), and the target "the whole space" is offered when
   installing into a space is allowed.
5. Fully keyboard-driven (↑/↓/Enter/Esc, Tab between facets); virtualised list.

## Consequences

- Acceptance tests run the selector against a 5 000-room fixture index.
