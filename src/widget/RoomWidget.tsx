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
 *
 * A RUNNING widget can ask for more (MSC2974 — NeoBoard does this when a feature
 * needing extra event types is switched on). That is a third pass, and it cannot
 * reuse the handshake: matrix-widget-api answers a second `capabilities` request
 * with "Capability negotiation already completed", and the rust machine only ever
 * learns capabilities from a handshake. So a newly granted capability is
 * remembered as a capability STRING, folded into the next handshake via the
 * pump's `capabilityExtras`, and the widget is reloaded once to perform it. Every
 * later open already carries the grant, so the reload happens once per
 * capability. When there is nothing new to grant — the request is already
 * covered, or the user declined — the pump answers `notify_capabilities`
 * directly, because the widget blocks until it hears the outcome.
 *
 * INVARIANT: the approved set only ever changes together with an iframe remount
 * (every write goes through `applyDecision`). Re-running the pump over a LIVE
 * widget would ask it to re-handshake, which it refuses — leaving the machine
 * with no capabilities at all.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { Ffi, RoomInterface } from "../matrix/ffi";
import { runWidgetPump, type WidgetPump } from "./driver";
import { widgetOrigin } from "./origin";
import { ConsentDialog } from "./ConsentDialog";
import {
  AUTO_APPROVED_KEYS,
  capabilityKeyOfString,
  capsFromStrings,
  listRequestedCapabilities,
  type RequestedCapability,
} from "./capabilities";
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
 *
 * `fullscreen` is in the list (and `allowFullScreen` on the element, the legacy
 * form browsers still key off) because a widget's own fullscreen button calls
 * `requestFullscreen()` on its document: without the grant that rejects with
 * "Disallowed by permissions policy", and NeoBoard — which logs and swallows the
 * error — just shows a button that does nothing. On a phone that button is the
 * difference between a usable presentation and none.
 */
const IFRAME_ALLOW =
  "camera; microphone; autoplay; encrypted-media; display-capture; " +
  "clipboard-write; screen-wake-lock; speaker-selection; fullscreen";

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

/**
 * Capability STRINGS granted during a runtime renegotiation, kept next to the
 * decision and keyed the same way. Strings, not approval keys, because they are
 * replayed into the next handshake as a capability request — and because that is
 * the form the widget itself used to ask for them.
 */
const extrasStorageKey = (origin: string, widgetId: string) =>
  `marcade.consent.extra.v1.${origin}|${widgetId}`;

function loadExtras(origin: string, widgetId: string): string[] {
  try {
    const raw = localStorage.getItem(extrasStorageKey(origin, widgetId));
    const parsed: unknown = raw === null ? [] : JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((c): c is string => typeof c === "string") : [];
  } catch {
    return [];
  }
}

function saveExtras(origin: string, widgetId: string, extras: readonly string[]) {
  try {
    localStorage.setItem(extrasStorageKey(origin, widgetId), JSON.stringify(extras));
  } catch {
    /* private-mode / disabled storage: the grant just isn't remembered */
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
  /** Current room state for the widget's state reads — see driver.ts readRoomState. */
  readRoomState?: (eventType: string, stateKey: string | null) => Promise<unknown[]>;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  // Kept in a ref so a changing provider identity (e.g. sessionInfo arriving
  // after mount) does NOT restart the pump mid-handshake — the pump calls it
  // lazily, only when the widget actually asks for transports.
  const rtcTransportsRef = useRef(props.rtcTransports);
  rtcTransportsRef.current = props.rtcTransports;
  const readRoomStateRef = useRef(props.readRoomState);
  readRoomStateRef.current = props.readRoomState;
  const origin = widgetOrigin(props.resolvedUrl) ?? "";
  // null = undecided (first pass, deny all + prompt); a Set = the user's decision.
  const [approved, setApproved] = useState<Set<string> | null>(() =>
    loadDecision(origin, props.widgetId),
  );
  const [requested, setRequested] = useState<readonly RequestedCapability[] | null>(null);
  // Capability strings granted mid-session, replayed into every later handshake.
  const [extras, setExtras] = useState<string[]>(() => loadExtras(origin, props.widgetId));
  // Bumped whenever the decision changes, to force the iframe to remount (see
  // the INVARIANT in the file header).
  const [reloads, setReloads] = useState(0);
  // A running widget's request for more capabilities, pending the user's answer.
  const [renegotiation, setRenegotiation] = useState<{
    readonly newly: readonly RequestedCapability[];
    readonly asked: readonly string[];
  } | null>(null);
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
  // The pump's callbacks outlive the render that created them (the pump is only
  // rebuilt on remount), so everything they read lives in a ref.
  const pumpRef = useRef<WidgetPump | null>(null);
  const grantedRef = useRef<ReadonlySet<string>>(new Set());
  const approvedRef = useRef(approved);
  approvedRef.current = approved;
  const extrasRef = useRef(extras);
  extrasRef.current = extras;
  const renegotiateRef = useRef<(asked: string[]) => void>(() => {});

  // Reset consent state when the widget identity changes.
  useEffect(() => {
    setApproved(loadDecision(origin, props.widgetId));
    setExtras(loadExtras(origin, props.widgetId));
    setRequested(null);
    setRenegotiation(null);
    setPumpError("");
    setAlive(false);
    setStalled(false);
    grantedRef.current = new Set();
  }, [origin, props.widgetId]);

  // Rebuilt only when a grant is added, which always coincides with a remount.
  const extraCaps = useMemo(() => capsFromStrings(extras), [extras]);

  useEffect(() => {
    if (!ref.current) return;
    // Per-message logging is expensive (stringify each postMessage) — opt-in via
    // `?debug` only. (No vite/client types here, so no import.meta.env.)
    const debug = new URLSearchParams(window.location.search).has("debug");
    const pump = runWidgetPump({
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
      onCapabilitiesGranted: (granted) => {
        grantedRef.current = granted;
      },
      // The widget asked for more while running. Handled through a ref so the
      // live handler is used, not the one captured when the pump was built.
      onCapabilitiesRenegotiated: (asked) => renegotiateRef.current(asked),
      // Replay mid-session grants: the widget states only its initial list, so
      // without these the machine would never hear about them again.
      capabilityExtras: extraCaps,
      onError: (message) => setPumpError(message),
      rtcTransports: () => rtcTransportsRef.current?.() ?? Promise.resolve([]),
      readRoomState: (type, stateKey) =>
        readRoomStateRef.current
          ? readRoomStateRef.current(type, stateKey)
          : Promise.reject(new Error("no room state reader")),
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
    pumpRef.current = pump;
    return () => {
      if (pumpRef.current === pump) pumpRef.current = null;
      pump.dispose();
    };
    // Re-runs in lockstep with the iframe remount (`phase` + `reloads` form its
    // key), never on its own: a pump restart asks the widget to re-handshake,
    // and a live widget refuses. See the INVARIANT in the file header.
  }, [props.ffi, props.room, props.widgetId, props.resolvedUrl, approved, reloads, extraCaps]);

  // If the widget never says anything, tell the user instead of showing a void.
  useEffect(() => {
    if (alive) return;
    const t = setTimeout(() => setStalled(true), FIRST_MESSAGE_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [alive, approved]);

  /**
   * The ONE place the decision changes. Always remounts the iframe with it, so a
   * pump restart never lands on a widget that has already finished its handshake
   * (see the INVARIANT in the file header).
   */
  const applyDecision = (next: Set<string> | null, nextExtras: string[]) => {
    saveExtras(origin, props.widgetId, nextExtras);
    setExtras(nextExtras);
    if (next === null) {
      try {
        localStorage.removeItem(consentStorageKey(origin, props.widgetId));
      } catch {
        /* ignore */
      }
    } else {
      saveDecision(origin, props.widgetId, next);
    }
    setApproved(next);
    grantedRef.current = new Set();
    // The remount gives us a brand-new widget instance, so the liveness
    // watchdog has to start over — otherwise a reload that comes up dead is
    // still reported as alive from the previous instance.
    setAlive(false);
    setStalled(false);
    setReloads((n) => n + 1);
  };

  const decide = (decision: Set<string>) => applyDecision(decision, extrasRef.current);

  const resetPermissions = () => {
    setRequested(null);
    setRenegotiation(null);
    // Extras go with the decision: keeping them would silently re-grant
    // mid-session permissions the user just revoked.
    applyDecision(null, []);
  };

  /**
   * Answer a runtime capability request (MSC2974). Either the machine has to be
   * told about something new — which costs one widget reload, because only a
   * fresh handshake can widen its grant — or there is nothing to add and the
   * widget just needs to hear the outcome.
   */
  const settleRenegotiation = (asked: readonly string[], decision: Set<string> | null) => {
    setRenegotiation(null);
    const nextApproved = new Set([...(approvedRef.current ?? []), ...(decision ?? [])]);
    const already = new Set(extrasRef.current);
    // Approved, but the machine has never been handed it. Strings already
    // injected are skipped: if one reload did not make the machine grant it,
    // another never will — and that is what bounds this to one reload each.
    const inject = asked.filter((cap) => {
      const key = capabilityKeyOfString(cap);
      return key !== null && nextApproved.has(key) && !grantedRef.current.has(key) && !already.has(cap);
    });
    if (inject.length > 0) {
      applyDecision(nextApproved, [...extrasRef.current, ...inject]);
      return;
    }
    if (decision && decision.size > 0) {
      // Nothing left to inject (all of it was replayed before and still did not
      // take) — record the decision anyway, with the remount applyDecision owes.
      applyDecision(nextApproved, extrasRef.current);
      return;
    }
    // Declined, or already covered: the widget is blocked until it is told.
    pumpRef.current?.notifyCapabilities(
      asked,
      asked.filter((cap) => {
        const key = capabilityKeyOfString(cap);
        return key !== null && grantedRef.current.has(key);
      }),
    );
  };

  renegotiateRef.current = (asked: string[]) => {
    const requestedNow = listRequestedCapabilities(capsFromStrings(asked));
    const have = approvedRef.current ?? new Set<string>();
    const newly = requestedNow.filter((r) => !have.has(r.key) && !AUTO_APPROVED_KEYS.has(r.key));
    if (newly.length === 0) {
      settleRenegotiation(asked, null);
      return;
    }
    setRenegotiation({ newly, asked });
  };

  // Remount the iframe when the decision arrives so the fresh pump handshakes
  // against a fresh widget instance. `reloads` covers the mid-session grants,
  // where the phase does not change but the handshake still has to be redone.
  const phase = approved === null ? "pending" : "granted";
  const iframeKey = `${phase}:${reloads}`;
  const showConsent = approved === null && requested !== null;

  const dialog = useMemo(() => {
    // A running widget's request wins the slot: the initial dialog is already
    // answered by the time one can arrive.
    if (renegotiation) {
      return (
        <ConsentDialog
          widgetName={props.widgetName}
          origin={origin}
          requested={renegotiation.newly}
          note="This widget is already running and is asking for more. Allowing reloads it once; after that the permission is remembered."
          onDecision={(decision) => settleRenegotiation(renegotiation.asked, decision)}
        />
      );
    }
    return showConsent ? (
      <ConsentDialog widgetName={props.widgetName} origin={origin} requested={requested!} onDecision={decide} />
    ) : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showConsent, requested, renegotiation, props.widgetName, origin]);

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
        <dt>granted to the driver</dt>
        <dd>
          <code>{[...grantedRef.current].join(", ") || "(none)"}</code>
        </dd>
        <dt>runtime grants (MSC2974)</dt>
        <dd>
          <code>{extras.join(", ") || "(none)"}</code>
          {renegotiation && <code> — pending: {renegotiation.newly.map((r) => r.key).join(", ")}</code>}
        </dd>
        <dt>widget reloads</dt>
        <dd>
          <code>{reloads}</code>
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
        key={iframeKey}
        ref={ref}
        data-widget-id={props.widgetId}
        data-testid="widget-frame"
        title={props.widgetId}
        sandbox={SANDBOX}
        allow={IFRAME_ALLOW}
        allowFullScreen
        referrerPolicy="no-referrer"
        src={props.resolvedUrl}
        // Fill the focused-widget container, and nothing more. There used to be
        // a 600px floor here, on the belief that matrix-widget-toolkit refuses a
        // viewport below ~600px. That belief was wrong and the floor was the
        // actual phone bug: the toolkit never measures the viewport (verified
        // running NeoBoard in a 500x186 frame), and because the app shell is
        // min-height based, a widget that could not shrink pushed the DOCUMENT
        // past the screen instead of fitting in it.
        //
        // The "Mobile clients are not supported" screen that story came from is
        // a HANDSHAKE-failure screen with a misleading name: the toolkit shows it
        // when the client substituted `$matrix_room_id` but `widgetId`/
        // `parentUrl` never arrived usable (see the duplicate-widgetId note in
        // apps/catalog.ts, which is the real way to trigger it).
        style={{ flex: 1, width: "100%", height: "100%", border: 0, display: "block" }}
      />
      {dialog}
    </div>
  );
}
