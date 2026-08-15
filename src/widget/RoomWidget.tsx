/**
 * Renders a widget in an iframe and runs the clean-room pump against a synced
 * room (ADR 0004/0006/0009). Mirrors aurora's iframe sandbox flags (reference
 * only) but the pump wiring is our own (src/widget/driver.ts).
 *
 * Strict-mode capability consent (ADR 0006) is a two-pass flow, because the FFI
 * capability callback is synchronous and cannot await a dialog:
 *   1. Run the pump with no approved capabilities (deny all). The widget's
 *      request is captured via `onCapabilitiesRequested` and shown in a consent
 *      dialog.
 *   2. On the user's decision, persist it and re-run the pump (remounting the
 *      iframe so the widget re-handshakes) with the approved subset.
 * A remembered decision skips the dialog.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { Ffi, RoomInterface } from "../matrix/ffi";
import { runWidgetPump } from "./driver";
import { ConsentDialog } from "./ConsentDialog";
import type { RequestedCapability } from "./capabilities";

const SANDBOX =
  "allow-forms allow-popups allow-popups-to-escape-sandbox " +
  "allow-same-origin allow-scripts allow-presentation allow-downloads";

const consentStorageKey = (widgetId: string) => `marcade.consent.v1.${widgetId}`;

/** Load a remembered decision. null = no decision yet (an empty set is a real "deny all"). */
function loadDecision(widgetId: string): Set<string> | null {
  try {
    const raw = localStorage.getItem(consentStorageKey(widgetId));
    if (raw === null) return null;
    return new Set(JSON.parse(raw) as string[]);
  } catch {
    return null;
  }
}

function saveDecision(widgetId: string, approved: Set<string>) {
  try {
    localStorage.setItem(consentStorageKey(widgetId), JSON.stringify([...approved]));
  } catch {
    /* private-mode / disabled storage: decision just isn't remembered */
  }
}

export function RoomWidget(props: {
  ffi: Ffi;
  room: RoomInterface;
  widgetId: string;
  resolvedUrl: string;
  /**
   * Whether to wait for the widget's `content_loaded` before sending
   * capabilities. Must match the widget's own expectation: the widget-toolkit
   * (Nordeck: NeoBoard/poll/…) uses `waitForIframeLoad: false` and never sends
   * content_loaded, so waiting deadlocks the handshake. Defaults to true only
   * for widgets that declare it (e.g. the m1 test fixture).
   */
  initAfterContentLoad?: boolean;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  // null = undecided (first pass, deny all + prompt); a Set = the user's decision.
  const [approved, setApproved] = useState<Set<string> | null>(() =>
    loadDecision(props.widgetId),
  );
  const [requested, setRequested] = useState<readonly RequestedCapability[] | null>(null);

  // Reset consent state when the widget identity changes.
  useEffect(() => {
    setApproved(loadDecision(props.widgetId));
    setRequested(null);
  }, [props.widgetId]);

  useEffect(() => {
    if (!ref.current) return;
    const dispose = runWidgetPump({
      ffi: props.ffi,
      room: props.room,
      widgetId: props.widgetId,
      resolvedUrl: props.resolvedUrl,
      // Honor the widget's declared waitForIframeLoad. When true the driver waits
      // for content_loaded before sending capabilities; toolkit widgets set it
      // false and never send content_loaded (waiting would deadlock the handshake).
      initAfterContentLoad: props.initAfterContentLoad ?? true,
      iframe: ref.current,
      mode: "strict",
      // undecided ⇒ deny all (undefined); decided ⇒ enforce the approved subset.
      approved: approved ?? undefined,
      onCapabilitiesRequested: (req) => setRequested(req),
      onTraffic: (dir, msg) => {
        const action = (msg as { action?: string })?.action ?? "";
        // eslint-disable-next-line no-console
        console.log(`[pump] ${dir} ${action}`, JSON.stringify(msg).slice(0, 200));
      },
    });
    return dispose;
    // Re-run (and remount the iframe, via `phase` key) when the decision lands so
    // the widget re-handshakes with its granted capabilities.
  }, [props.ffi, props.room, props.widgetId, props.resolvedUrl, props.initAfterContentLoad, approved]);

  const decide = (decision: Set<string>) => {
    saveDecision(props.widgetId, decision);
    setApproved(decision);
  };

  // Remount the iframe when the decision arrives so the fresh pump handshakes
  // against a fresh widget instance.
  const phase = approved === null ? "pending" : "granted";
  const showConsent = approved === null && requested !== null;

  const dialog = useMemo(
    () =>
      showConsent ? (
        <ConsentDialog widgetId={props.widgetId} requested={requested!} onDecision={decide} />
      ) : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [showConsent, requested, props.widgetId],
  );

  return (
    <div style={{ position: "relative" }}>
      <iframe
        key={phase}
        ref={ref}
        data-widget-id={props.widgetId}
        data-testid="widget-frame"
        title={props.widgetId}
        sandbox={SANDBOX}
        src={props.resolvedUrl}
        // Tall enough for real widgets: the matrix-widget-toolkit refuses to run
        // below ~600px ("Mobile clients are not supported"). Fill the viewport,
        // never drop under 600px.
        style={{ width: "100%", height: "78vh", minHeight: 600, border: "1px solid #ccc" }}
      />
      {dialog}
    </div>
  );
}
