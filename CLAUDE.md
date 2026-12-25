# Working on Marcade

Spec-driven (ADR 0013): the ADRs in `docs/adr/` are the spec, `docs/v2/RELEASE-PLAN.md`
the plan.

- A new feature or changed behaviour starts as a new ADR or an *Amendment* to one —
  before code. Superseding, never silent edits.
- New words go into `CONTEXT.md` first.
- PRs name the ADRs they implement and the test that proves each *done when*.
- Learnings (SDK quirks, wiring tricks, refuted assumptions) are appended to the ADR
  they concern as dated *Learning* lines.
