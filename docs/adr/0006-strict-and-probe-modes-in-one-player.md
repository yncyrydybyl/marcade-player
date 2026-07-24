# One Player, two modes: strict and probe

The Player is a single codebase with two selectable modes rather than two separate
artifacts. **Strict mode** is the real fallback: it enforces capability negotiation,
obtains user consent for capabilities, and validates iframe origins. **Probe mode**
deliberately relaxes those protections — permissive capabilities, wildcard origins,
malformed `postMessage`, broken to-device — with everything logged, to expose Matrix
Widget API weaknesses. The whole value of probing is bending *the same* Driver, so
both modes share it via a single switchable enforcement chokepoint.

## Consequences

- Capability enforcement, consent, and origin checking must be one switchable
  chokepoint in the Driver layer, not logic scattered across call sites — otherwise
  the two modes drift and probe findings stop reflecting the strict Player.
- Until M1 ("Stable"), only strict mode is built, and consent + origin checks are
  real requirements, not stubs. Probe mode comes after M1.
- `aurora`'s allow-everything `capabilityProvider` (its "WRONG" comment) is NOT the
  probe mode — it is a bug that strict mode must implement correctly first.

## Considered Options

- **Two modes in one Player (chosen).** Shared Driver, switched by flag/build.
- **Two separate artifacts.** Rejected: a standalone probe harness would drift from
  the strict Player, so findings would no longer describe the shipped fallback.
