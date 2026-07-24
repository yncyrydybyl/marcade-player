# Widget discovery and URL template substitution live in our TS layer, not the SDK

The Player reads widget state events / account data and performs URL template
substitution in its own TypeScript layer, above `matrix-rust-sdk`, handing the
Driver a fully-resolved widget URL. We do not rely on the SDK to build
`WidgetSettings` from a state event. For M1 this is TS-only; contributing the
missing path back into the Rust fork is deferred (option c).

## Why (the surprising part)

The obvious assumption is "the SDK does this." It does not, for generic widgets:

- `matrix-sdk-ffi`'s create-`WidgetSettings`-from-state-event path is **explicitly
  unimplemented** ("currently unimplemented" in the FFI docs). Only
  `newVirtualElementCallWidget(...)` is implemented — the Driver was built
  Element-Call-first. `aurora` sidesteps this by hand-building `WidgetSettings`
  (`widgetId`, `initAfterContentLoad`, `rawUrl`) and never reading the state event
  through the SDK.
- The SDK's `generateWebviewUrl` substitutes only a limited placeholder set
  (`$widgetId, $parentUrl, $userId, $lang, $fontScale, $analyticsID`). Our reference
  widgets need the **Element/spec** set instead: `expenses-matrix-widget` requires
  `$matrix_widget_id, $matrix_user_id, $matrix_room_id,
  $org.matrix.msc4039.matrix_base_url, $org.matrix.msc3819.matrix_device_id`, and
  BarCamp/NeoBoard (via `@nordeck/matrix-widget-toolkit`) expect the same
  convention. The SDK would leave those `$…` tokens unsubstituted.
- Element Web — the reference implementation — does discovery (state events
  `im.vector.modular.widgets` / `m.widget`, plus account-data user widgets) and the
  full template substitution itself in TS, then feeds a resolved URL to
  `ClientWidgetApi`. We follow that model.

## Consequences

- We duplicate logic that arguably belongs in the SDK, and own it.
- Owning the discovery + template path is an asset for the weakness study: it is
  where probe mode (ADR 0006) injects malformed URLs and parameters.
- The Call-centric, generic-widget-hostile state-event path in the Rust Driver is
  itself a recorded Widget API weakness finding.
- Deferred: implement `from_widget_state_event` + the Element placeholder set in the
  Rust fork (ADR 0005) as a later upstream-able contribution.
