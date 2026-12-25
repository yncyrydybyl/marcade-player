# ADR 0033 — Trust comes from the client; capabilities are declared up front

Status: Accepted (2026-12-25). Refines ADR 0006 and 0017 §4. Source: Widget Clinic
2026-12-08 and 2026-12-22, `docs/v2/ux/UX-CONCEPTS.md` §7.

## Context

WG consensus: the user trusts the client, and the client decides whom to trust. An
allow list in the client config (or an organisation's policy, fetched by the client)
needs no spec. The openDesk lifecycle module already auto-grants NeoBoard this way.
The 2026-12-08 clinic notes: no automatic approval of state events; ask on demand.

## Decision

1. **Trust vectors**, strongest first:
   - `config`: domains, or app space ids, trusted in Marcade's runtime config (an
     organisation's deployment);
   - `listing`: a curator listing with a trust level (ADR 0027 §5) from a store in
     config;
   - `room`: the app was installed by someone who may edit room state;
   - none.
2. Apps **declare** their capabilities: `capabilities` in `m.app` (SPEC §4), or in the
   store listing. Declared ones are shown in the install sheet and granted there;
   anything else is asked for at runtime, in a bar, not a modal.
3. Automatic grants: `config` gets every declared capability. `listing` and `room` get
   only the declared read capabilities. **Writing state events is never automatic**,
   except under `config`.
4. Grants are stored **per user** in account data (`io.marcade.grants`, key =
   App identity), scoped to a room or to all rooms. They are re-checked when the source
   or the declared list changes.
5. Every prompt says **who will see the app**: everyone in the room, or only me.

## Consequences

- One install = one prompt, in most cases.
- `io.marcade.grants` is readable by other Marcade sessions; v1 grants are migrated at V7.
- Probe mode (Q3) bypasses this ADR on purpose and says so on screen.
