# ADR 0013 — Spec-driven development: ADR → release plan → code

Status: Accepted (2026-12-25).

## Decision

1. **The ADRs are the spec.** Every behaviour a release ships traces to an ADR in
   `docs/adr/`. An ADR is short: Status, Decision (numbered, testable), Consequences.
   Context only as much as the decision needs.
2. **A new feature starts as text.** Before code: a new ADR, or an *Amendment* section
   on an existing one. Changing a decision means superseding it, never silent edits.
3. **A release is a plan over ADRs.** `docs/vN/RELEASE-PLAN.md` lists milestones; each
   milestone names the ADRs it implements and its *done when* (an e2e or unit test that
   proves it).
4. **Learnings flow back.** Anything found while building (an SDK quirk, a wiring
   trick, a refuted assumption) is appended to the ADR it concerns as a dated
   *Learning* line, or becomes a new ADR if it changes a decision.
5. **Glossary first.** New words go into `CONTEXT.md` before they appear in UI or code.

## Consequences

- PRs reference the ADR numbers they implement; a PR with new behaviour and no ADR
  reference is incomplete.
- `CLAUDE.md` points agents at this process.
