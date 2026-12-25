# ADR 0034 — Apps are told where they are shown; input apps open from "+"

Status: Accepted (2026-12-25). Source: Widget Clinic 2026-12-22 (Android home-screen
widget demo, expenses example, timeline discussion).

## Decision

1. **Display context** is not in the state event. The widget asks the host at runtime.
   Contexts: `fullscreen`, `sidebar`, `homescreen`, `input`, `timeline`, plus optional
   `data` (e.g. the expenses group, or the PDF and signature position from a timeline
   event).
2. Until the WG's context MSC exists, Marcade answers an unstable action
   `io.marcade.get_context` and adds `#context=<name>` to the URL for legacy widgets.
   We drop both once the MSC lands.
3. **Input apps**: an App that declares `contexts: ["input"]` appears in a "+" menu on
   the room page. It opens as a short-lived sheet, posts into the room as the user, and
   closes. No state event is written (ADR 0017 personal app).
4. **Timeline**: an extensible event can name a widget that is **already in the room**,
   and the client opens it with `timeline` context and the event as `data`. One web app
   per event is never loaded.

## Consequences

- The room page (ADR 0024) gets a minimal composer row: "+" and a text field.
- Home-screen links (ADR 0022) open with `homescreen`.
- We feed our action shape to the WG context MSC (SPEC §9).
