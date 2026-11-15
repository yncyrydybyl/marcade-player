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
import { widgetOrigin } from "./origin";
import { ConsentDialog } from "./ConsentDialog";
import { AUTO_APPROVED_KEYS, type RequestedCapability } from "./capabilities";
import { isDebugEnabled, onDebugChanged } from "../ui/debug";

const SANDBOX =
  "allow-forms allow-popups allow-popups-to-escape-sandbox " +
  "allow-same-origin allow-scripts allow-presentation allow-downloads";

/**
 * Permissions-Policy delegation for the widget iframe. Without this, Chromium
 * hard-blocks getUserMedia/screen-share in cross-origin iframes regardless of
 * any user consent — which breaks call widgets (Element Call). Same list
 * Element Web delegates to widgets; the browser's own permission prompt for
 * the widget origin still applies on top.
 */
const IFRAME_ALLOW =
  "camera; microphone; autoplay; encrypted-media; display-capture; " +
  "clipboard-write; screen-wake-lock; speaker-selection";

/**
 * Consent decisions are keyed by ORIGIN + widgetId, not widgetId alone: the
 * widgetId is the state_key of a room state event, which any room member can
 * choose freely — a malicious widget could otherwise inherit the grants of a
 * trusted one just by reusing its id.
 */
const consentStorageKey = (origin: string, widgetId: string) =>
  `marcade.consent.v1.${origin}|${widgetId}`;

/** Load a remembered decision. null = no decision yet (an empty set is a real "deny all"). */
function loadDecision(origin: string, widgetId: string): Set<string> | null {
  try {
    const raw = localStorage.getItem(consentStorageKey(origin, widgetId));
    if (raw === null) return null;
    return new Set(JSON.parse(raw) as string[]);
  } catch {
    return null;
  }
}

function saveDecision(origin: string, widgetId: string, approved: Set<string>) {
  try {
    localStorage.setItem(consentStorageKey(origin, widgetId), JSON.stringify([...approved]));
  } catch {
    /* private-mode / disabled storage: decision just isn't remembered */
  }
}

/** How long we wait for the widget's first message before flagging it dead. */
const FIRST_MESSAGE_TIMEOUT_MS = 15_000;

export function RoomWidget(props: {
  ffi: Ffi;
  room: RoomInterface;
  widgetId: string;
  /** Display name for the consent dialog (widgetDisplayName). */
  widgetName: string;
  resolvedUrl: string;
  /**
   * The widget event's raw `waitForIframeLoad` flag. DIAGNOSTIC ONLY — it does
   * not gate the handshake any more (see the `initAfterContentLoad` note in
   * driver.ts: the flag is inverted relative to its name and wrong in the wild,
   * so the pump always negotiates on the widget's first message instead). Shown
   * in the debug panel because a wrong value is still worth seeing.
   */
  waitForIframeLoad?: boolean;
  /** MSC4143 transport discovery for call widgets — see driver.ts rtcTransports. */
  rtcTransports?: () => Promise<unknown[]>;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  // Kept in a ref so a changing provider identity (e.g. sessionInfo arriving
  // after mount) does NOT restart the pump mid-handshake — the pump calls it
  // lazily, only when the widget actually asks for transports.
  const rtcTransportsRef = useRef(props.rtcTransports);
  rtcTransportsRef.current = props.rtcTransports;
  const origin = widgetOrigin(props.resolvedUrl) ?? "";
  // null = undecided (first pass, deny all + prompt); a Set = the user's decision.
  const [approved, setApproved] = useState<Set<string> | null>(() =>
    loadDecision(origin, props.widgetId),
  );
  const [requested, setRequested] = useState<readonly RequestedCapability[] | null>(null);
  // Real pump/driver failures, surfaced instead of a silently dead iframe.
  const [pumpError, setPumpError] = useState("");
  // True once the widget has sent ANY message — used for the "not responding" hint.
  const [alive, setAlive] = useState(false);
  const [stalled, setStalled] = useState(false);
  // Debug mode (Settings toggle, live via window event): widget-parameter panel
  // + a ring buffer of the last widget-api messages (diagnosing handshake
  // failures like a widget's own ready-timeout needs the real timeline).
  const [debugOn, setDebugOn] = useState(isDebugEnabled);
  useEffect(() => onDebugChanged(setDebugOn), []);
  const [traffic, setTraffic] = useState<readonly string[]>([]);
  const debugRef = useRef(debugOn);
  debugRef.current = debugOn;

  // Reset consent state when the widget identity changes.
  useEffect(() => {
    setApproved(loadDecision(origin, props.widgetId));
    setRequested(null);
    setPumpError("");
    setAlive(false);
    setStalled(false);
  }, [origin, props.widgetId]);

  useEffect(() => {
    if (!ref.current) return;
    // Per-message logging is expensive (stringify each postMessage) — opt-in via
    // `?debug` only. (No vite/client types here, so no import.meta.env.)
    const debug = new URLSearchParams(window.location.search).has("debug");
    const dispose = runWidgetPump({
      ffi: props.ffi,
      room: props.room,
      widgetId: props.widgetId,
      resolvedUrl: props.resolvedUrl,
      iframe: ref.current,
      mode: "strict",
      // undecided ⇒ deny all (undefined); decided ⇒ enforce the approved subset.
      approved: approved ?? undefined,
      onCapabilitiesRequested: (req) => {
        // Requests consisting ONLY of auto-approvable flags (e.g. Hookshot's
        // lone `requiresClient`) are granted without a dialog: prompting for a
        // no-data-access flag is noise, and the human latency can outlive the
        // widget's own handshake timeout (Hookshot: 5s on `ready`).
        if (req.length > 0 && req.every((r) => AUTO_APPROVED_KEYS.has(r.key))) {
          decide(new Set(req.map((r) => r.key)));
          return;
        }
        setRequested(req);
      },
      onError: (message) => setPumpError(message),
      rtcTransports: () => rtcTransportsRef.current?.() ?? Promise.resolve([]),
      onTraffic: (dir, msg) => {
        if (dir === "in") setAlive(true);
        // Per-message work only in debug mode (?debug query or the Settings
        // toggle) — stringifying every postMessage is too hot for normal runs.
        if (!debug && !debugRef.current) return;
        const action = (msg as { action?: string })?.action ?? "";
        const line = `${new Date().toISOString().slice(11, 23)} ${dir === "in" ? "→" : "←"} ${action} ${JSON.stringify(msg).slice(0, 180)}`;
        // eslint-disable-next-line no-console
        console.log(`[pump] ${dir} ${action}`, JSON.stringify(msg).slice(0, 200));
        setTraffic((prev) => (prev.length >= 50 ? [...prev.slice(-49), line] : [...prev, line]));
      },
    });
    return dispose;
    // Re-run (and remount the iframe, via `phase` key) when the decision lands so
    // the widget re-handshakes with its granted capabilities.
  }, [props.ffi, props.room, props.widgetId, props.resolvedUrl, approved]);

  // If the widget never says anything, tell the user instead of showing a void.
  useEffect(() => {
    if (alive) return;
    const t = setTimeout(() => setStalled(true), FIRST_MESSAGE_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [alive, approved]);

  const decide = (decision: Set<string>) => {
    saveDecision(origin, props.widgetId, decision);
    setApproved(decision);
  };

  const resetPermissions = () => {
    try {
      localStorage.removeItem(consentStorageKey(origin, props.widgetId));
    } catch {
      /* ignore */
    }
    setApproved(null);
    setRequested(null);
  };

  // Remount the iframe when the decision arrives so the fresh pump handshakes
  // against a fresh widget instance.
  const phase = approved === null ? "pending" : "granted";
  const showConsent = approved === null && requested !== null;

  const dialog = useMemo(
    () =>
      showConsent ? (
        <ConsentDialog
          widgetName={props.widgetName}
          origin={origin}
          requested={requested!}
          onDecision={decide}
        />
      ) : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [showConsent, requested, props.widgetName, origin],
  );

  const banner = pumpError
    ? `Widget error: ${pumpError}`
    : stalled && !alive
      ? "The widget hasn’t responded yet. It may be blocked from embedding, offline — or it was denied permissions."
      : "";

  // Debug panel: every parameter this view knows about the widget, plus the
  // live widget-api message log. Read-only; secrets never appear here (the
  // resolved URL carries ids, not tokens).
  const debugPanel = debugOn ? (
    <details className="mc-widget-debug" data-testid="widget-debug" open>
      <summary>Widget debug — {props.widgetId}</summary>
      <dl className="mc-widget-debug-grid">
        <dt>widgetId</dt>
        <dd>
          <code>{props.widgetId}</code>
        </dd>
        <dt>origin</dt>
        <dd>
          <code>{origin || "(none)"}</code>
        </dd>
        <dt>resolved URL</dt>
        <dd>
          <code>{props.resolvedUrl}</code>
        </dd>
        <dt>waitForIframeLoad</dt>
        <dd>
          <code>
            {props.waitForIframeLoad === undefined ? "(unset)" : String(props.waitForIframeLoad)} —
            not used for gating; capabilities are negotiated on the widget&rsquo;s first message
          </code>
        </dd>
        <dt>consent phase</dt>
        <dd>
          <code>{phase}</code>
        </dd>
        <dt>approved</dt>
        <dd>
          <code>{approved === null ? "(undecided)" : approved.size === 0 ? "(deny all)" : [...approved].join(", ")}</code>
        </dd>
        <dt>requested</dt>
        <dd>
          <code>{requested === null ? "(none yet)" : requested.map((r) => r.key).join(", ") || "(empty)"}</code>
        </dd>
        <dt>widget state</dt>
        <dd>
          <code>
            {alive ? "alive (has messaged)" : stalled ? "STALLED (never messaged)" : "waiting for first message"}
            {pumpError ? ` — pump error: ${pumpError}` : ""}
          </code>
        </dd>
      </dl>
      <pre className="mc-widget-debug-log" data-testid="widget-debug-log">
        {traffic.length ? traffic.join("\n") : "(no widget-api messages yet — messages are only captured while debug mode is on)"}
      </pre>
    </details>
  ) : null;

  return (
    <div style={{ position: "relative", flex: 1, minHeight: 0, display: "flex", flexDirection: "column", width: "100%" }}>
      {debugPanel}
      {banner && (
        <div className="mc-widget-banner" role="alert">
          <span style={{ flex: 1 }}>{banner}</span>
          <button type="button" className="mc-btn mc-btn-secondary mc-btn-inline" onClick={resetPermissions}>
            Reset permissions
          </button>
          <a
            className="mc-btn mc-btn-secondary mc-btn-inline"
            href={props.resolvedUrl}
            target="_blank"
            rel="noreferrer"
          >
            Open in new tab
          </a>
        </div>
      )}
      <iframe
        key={phase}
        ref={ref}
        data-widget-id={props.widgetId}
        data-testid="widget-frame"
        title={props.widgetId}
        sandbox={SANDBOX}
        allow={IFRAME_ALLOW}
        referrerPolicy="no-referrer"
        src={props.resolvedUrl}
        // Fill the focused-widget container. Floor at 600px tall: the
        // matrix-widget-toolkit refuses to run in a viewport below ~600px
        // ("Mobile clients are not supported").
        style={{ flex: 1, width: "100%", height: "100%", minHeight: 600, border: 0, display: "block" }}
      />
      {dialog}
    </div>
  );
}
