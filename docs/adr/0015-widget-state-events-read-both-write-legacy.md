# ADR 0015 — Widget state: read `m.widget` and legacy, write legacy

Status: Accepted (2026-12-25). Extends ADR 0007.

## Decision

1. Discovery reads **`m.widget` / `org.matrix.msc4411.widget` (MSC4411)** and
   **`im.vector.modular.widgets`**; parsing uses the SDK's `WidgetDefinition::parse`.
   Same state key in both → one installation, MSC4411 wins.
2. Installs **write `im.vector.modular.widgets`** (plus `io.element.widgets.layout`
   when asked) until Element Web reads `m.widget`. No dual-write (hosts reading both
   would show duplicates).
3. URL templating (`$matrix_room_id`, …) stays in our TS layer (ADR 0007), for legacy
   events only: MSC4411 removes templates on purpose, `m.widget` URLs load as they are.

## Consequences

- Apps installed from Marcade keep showing up in Element Web / Desktop.
- Switching the write format is a one-line amendment of this ADR when Element ships
  MSC4411.
