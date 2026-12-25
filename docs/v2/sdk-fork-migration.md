# Our matrix-rust-sdk fork vs. toger5's `matrix-sdk-uniffi-js`

Checked 2026-12-25. Ours: `vendor/`, matrix-sdk 0.18.0 (`7fdff14`, 2026-06-02), patches
0003–0010. Theirs: `toger5/matrix-widget-sdk` `10c3836`, SDK `main` at `ce05520`
(2026-11-13). Upstream compared at SDK `main` `cfcc754` (2026-12-23).

| Ours | What it does | Theirs / upstream | Action |
|---|---|---|---|
| 0003 wasm-aware device-code sleep | RFC8628 poll used `tokio::time::sleep`, traps on wasm (QR login) | upstream `main` now passes `matrix_sdk_common::sleep::sleep` | verify it is in at their pin `ce05520`; else wait for the next pin |
| 0004 QR error detail | `HumanQrLoginError::Unknown` → `Unknown(String)` | **still unit upstream** for login (grant side already carries a string) | upstream PR to matrix-rust-sdk |
| 0005 URL-safe device id | rejects Curve25519 keys with `/` `+` so the granter's `GET /devices/{id}` works | **not upstream** | upstream PR (and a Synapse issue: the route should accept an encoded `/`) |
| 0006 drop `experimental-search` | tantivy doesn't build for wasm | done by their `build.sh` | none |
| 0007 widget caps TURN + upload | rust-sdk widget driver | host SDK covers both (MSC3846, MSC4039) | obsolete with ADR 0014 |
| 0008 read_events limit + TURN | rust-sdk widget driver | host SDK timeline actions + compat wrapper | obsolete |
| 0009 user code before protocol accepted | shows the code early; Element X on Android freezes before `protocol_accepted` | **not upstream** | upstream PR |
| 0010 to-device `encrypted` flag | rust-sdk widget driver | backend `send_to_device_message(encrypted, …)` | obsolete |
| branch msc3869 `read_relations` | relations for widgets | `Room::relations_raw` + paginated backend `relations` | obsolete |
| `dedupe-wasm-*.mjs` | wasm-bindgen 0.2.105 emitted duplicate exports | they use 0.2.128 | check in V0 that the bug is gone |
| features `js, indexeddb` | — | `js, indexeddb, unstable-msc4354` | superset |
| — (planned required_state patch) | widget state in the room list | `sync_extra_state_for_all_rooms` | use theirs (ADR 0019) |

## To raise with toger5

1. **Edits to existing SDK files.** `sdk-additions/` only adds files; 0004/0005/0009
   change existing ones. Ask for a `patches/` step in `build.sh`, or carry the overlay
   ourselves until upstream merges them.
2. **A published package** (npm) with a tagged pin, so we depend on a version, not a
   checkout. The README already says it is "meant to move out of this repository".
3. **ubrn pin** on an unmerged branch (`neekolas/…uniffi-0.32`): fine for now, a risk
   for reproducible builds; ask to track ubrn#449.
4. One widget, one room (parity.md §4) vs. our issue #30 (BarCamp reads its parent
   space): see OPEN-QUESTIONS Q5.

## Pros / cons of moving

| + | − |
|---|---|
| no fork to keep alive; SDK 5 months newer | we follow someone else's pin cadence |
| raw-event, full-state, extra-state APIs the host needs | unreleased ubrn branch in the toolchain |
| size-tuned build (18.9 MB / 6.7 MB gz) | panics show function indices (stripped) |
| fixes flow to one place that Element folks also use | three QR fixes must be upstreamed first or carried |
