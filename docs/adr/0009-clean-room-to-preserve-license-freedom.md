# Clean-room the widget pump to preserve license freedom (decaying license option)

We reimplement the widget pump (the ~100-line `makeWidgetDriver` → `handle.send/recv`
→ iframe `postMessage` bridge) clean-room from `matrix-sdk-ffi` and the Widget API,
using `aurora` only as a reference for understanding — never copying its code. This
keeps the Player's own source free of copyleft so we can choose any license,
including a **decaying / Delayed Open Source Publication** license.

## Why

- `aurora` is **AGPL-3.0-only** (viral copyleft). Copying its widget pump would make
  the entire Player AGPL and make a decaying/BSL-style license impossible.
- The forked `matrix-rust-sdk` is **Apache-2.0** (permissive): upstream files keep
  Apache-2.0 + NOTICE, and our added code may carry whatever license we choose.
- The reference widgets (Nordeck BarCamp/NeoBoard, `matrix-widget-toolkit`, all
  Apache-2.0) are *loaded*, not linked, so they place no constraint on the Player's
  license.
- The clean-room cost is small (~100 lines; the FFI pattern is already understood)
  and buys full license optionality.

## Open / deferred

- The specific decaying-license variant is **not yet fixed**: candidates are
  Sentry's **FSL** (2 years → Apache-2.0 or MIT) or **BSL/BUSL** (4 years → Apache
  or GPL). To be decided at repo/license setup. (Not legal advice.)
- Practical guardrail: keep the Player's first-party code physically separated from
  the Apache-2.0 SDK fork so licensing boundaries stay clean.
