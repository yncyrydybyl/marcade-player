/**
 * Strict-mode capability consent (ADR 0006). Shown when a widget requests
 * capabilities and the user has not yet decided. The user approves a subset;
 * enforcement happens in the driver via `filterCapabilities` (capabilities.ts) —
 * this component only collects the decision.
 */
import { useMemo, useState } from "react";
import type { RequestedCapability } from "./capabilities";

const KIND_LABEL: Record<RequestedCapability["kind"], string> = {
  read: "Receive from the room",
  send: "Send to the room",
  flag: "Other",
};
const KIND_ORDER: RequestedCapability["kind"][] = ["send", "read", "flag"];

export function ConsentDialog(props: {
  /** The widget's display name (widgetDisplayName) — never the raw state key. */
  widgetName: string;
  /**
   * The widget's origin. The name is whatever the widget event says, so the
   * origin is shown with it: it is what the user actually grants.
   */
  origin: string;
  requested: readonly RequestedCapability[];
  /** Extra line of context, e.g. for a request made by an already-running widget. */
  note?: string;
  onDecision: (approved: Set<string>) => void;
}) {
  // Everything starts checked; the user unticks what they want to withhold.
  const [checked, setChecked] = useState<Set<string>>(
    () => new Set(props.requested.map((r) => r.key)),
  );

  const groups = useMemo(() => {
    const by: Record<string, RequestedCapability[]> = {};
    for (const r of props.requested) (by[r.kind] ??= []).push(r);
    return KIND_ORDER.filter((k) => by[k]?.length).map((k) => ({ kind: k, items: by[k] }));
  }, [props.requested]);

  const toggle = (key: string) =>
    setChecked((prev) => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Widget permissions"
      data-testid="consent-dialog"
      style={S.overlay}
    >
      <div style={S.card}>
        <h2 style={S.title}>Allow “{props.widgetName}” to…</h2>
        <p style={S.subtitle}>
          This widget
          {props.origin && (
            <>
              {" "}
              from <strong data-testid="consent-origin">{props.origin}</strong>
            </>
          )}{" "}
          is asking for the following permissions in this room. Grant only what you trust;
          you can decline any of them.
        </p>
        {props.note && (
          <p style={S.note} data-testid="consent-note">
            {props.note}
          </p>
        )}
        <div style={S.scroll}>
          {groups.map((g) => (
            <fieldset key={g.kind} style={S.group}>
              <legend style={S.legend}>{KIND_LABEL[g.kind]}</legend>
              {g.items.map((r) => (
                <label key={r.key} style={S.row}>
                  <input
                    type="checkbox"
                    checked={checked.has(r.key)}
                    onChange={() => toggle(r.key)}
                  />
                  <span>{r.label}</span>
                </label>
              ))}
            </fieldset>
          ))}
        </div>
        <div style={S.actions}>
          <button
            type="button"
            data-testid="consent-deny"
            onClick={() => props.onDecision(new Set())}
            style={S.deny}
          >
            Deny all
          </button>
          <button
            type="button"
            data-testid="consent-allow"
            onClick={() => props.onDecision(new Set(checked))}
            style={S.approve}
          >
            Allow selected ({checked.size})
          </button>
        </div>
      </div>
    </div>
  );
}

const S: Record<string, React.CSSProperties> = {
  overlay: {
    // Fixed (viewport-relative), not absolute: the widget host is now a
    // full-height flex container, and an absolute overlay could mis-size or hide
    // behind the iframe. Fixed + a high z-index guarantees the permission modal is
    // always centered on top and clickable, over the widget AND the topbar.
    position: "fixed",
    inset: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    background: "rgba(0,0,0,0.55)",
    zIndex: 1000,
  },
  card: {
    // Use the app's panel tokens (the old --bg/--fg fell back to dark-on-dark and
    // was unreadable in dark mode).
    background: "var(--card, #16181f)",
    color: "var(--text, #eceef3)",
    border: "1px solid var(--card-border, #262a34)",
    borderRadius: 8,
    padding: 20,
    width: "min(520px, 92%)",
    maxHeight: "90%",
    display: "flex",
    flexDirection: "column",
    boxShadow: "0 8px 32px rgba(0,0,0,0.45)",
  },
  title: { margin: "0 0 4px", fontSize: 18 },
  subtitle: { margin: "0 0 12px", fontSize: 13, opacity: 0.8 },
  note: { margin: "0 0 12px", fontSize: 13, opacity: 0.9 },
  scroll: { overflowY: "auto", flex: 1, display: "flex", flexDirection: "column", gap: 12 },
  group: { border: "1px solid var(--card-border, #262a34)", borderRadius: 6, padding: "8px 12px", margin: 0 },
  legend: { fontSize: 12, fontWeight: 600, textTransform: "uppercase", opacity: 0.7 },
  row: { display: "flex", gap: 8, alignItems: "flex-start", padding: "3px 0", fontSize: 13 },
  actions: { display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 },
  deny: {
    padding: "8px 14px",
    borderRadius: 6,
    border: "1px solid var(--card-border, #262a34)",
    background: "transparent",
    color: "var(--text, #eceef3)",
    cursor: "pointer",
  },
  approve: {
    padding: "8px 14px",
    borderRadius: 6,
    border: "none",
    background: "var(--accent, #7c7bff)",
    color: "#fff",
    fontWeight: 600,
    cursor: "pointer",
  },
};
