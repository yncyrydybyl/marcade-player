/**
 * The clean-room widget pump (ADR 0004/0006/0009).
 *
 * Bridges the rust-sdk widget driver (matrix-sdk-ffi) and a widget <iframe>:
 *   iframe --postMessage--> pump --handle.send--> rust driver
 *   rust driver --handle.recv--> pump --postMessage--> iframe
 *
 * The rust side runs the whole Widget API state machine + E2EE; this pump is a
 * thin message conveyor plus strict-mode enforcement (capability consent +
 * origin validation). Reimplemented from the FFI signatures and the widget
 * spec — NOT copied from aurora (AGPL). See ADR 0009.
 */

import type { Ffi, RoomInterface } from "../matrix/ffi";
import { isTrustedOrigin, widgetOrigin } from "./origin";
import {
  allCapabilityKeys,
  filterCapabilities,
  listPumpCapabilities,
  listRequestedCapabilities,
  mergeCaps,
  ALWAYS_ON_SCREEN_CAPABILITY,
  NAVIGATE_CAPABILITY,
  pumpCapabilityKey,
  type Mode,
  type RequestedCapability,
  type WidgetCaps,
} from "./capabilities";

const NONE: ReadonlySet<string> = new Set();

/**
 * MSC2974 — a running widget asking for MORE capabilities than it negotiated at
 * handshake time (NeoBoard does this when a feature that needs extra event types
 * is switched on). The vendored 0.18 machine ADVERTISES `org.matrix.msc2974` in
 * `supported_api_versions` but has no `FromWidgetRequest` arm for the action
 * (widget/machine/mod.rs even says so: "capability **re**negotiation (MSC2974),
 * which isn't implemented yet"), so forwarding it just earns the widget an
 * unknown-action error and it waits forever for a `notify_capabilities` that
 * never comes. The pump answers it instead — same pattern as the MSC4515 shim.
 */
const RENEGOTIATE_CAPABILITIES = "org.matrix.msc2974.request_capabilities";
const NOTIFY_CAPABILITIES = "notify_capabilities";
/**
 * …and the widget will not even ASK unless the host says it supports this. The
 * 0.18 machine leaves `org.matrix.msc2974` out of its `supported_api_versions`
 * reply (machine/from_widget.rs lists V0_0_1, V0_0_2, MSC2762,
 * MSC2762UpdateState, MSC2871, MSC3819, MSC4039 — the MSC2974 variant exists but
 * is never advertised), and matrix-widget-api throws "Capabilities have already
 * been negotiated" from `requestCapability` when the host has not advertised it.
 * So the shim has to announce itself as well as answer — exactly how the MSC4515
 * one works.
 */
const MSC2974_VERSION = "org.matrix.msc2974";
const MSC4515_VERSION = "org.matrix.msc4515";

/** Start a silent widget's driver this long after its iframe's `load`. */
export const FALLBACK_AFTER_LOAD_MS = 1500;
/** …or after this long at the latest, if `load` never arrives. */
export const FALLBACK_CAP_MS = 20_000;

export interface WidgetPumpOptions {
  ffi: Ffi;
  room: RoomInterface;
  widgetId: string;
  /** Resolved widget URL (placeholders already substituted, see template.ts). */
  resolvedUrl: string;
  iframe: HTMLIFrameElement;
  mode: Mode;
  /**
   * Capability keys the user has approved (see capabilities.ts). Consulted only
   * in strict mode. Undefined/empty ⇒ deny all — the correct first-pass state
   * before consent: the widget's request is captured via
   * {@link onCapabilitiesRequested}, the UI collects a decision, and the pump is
   * re-run with the approved set. Ignored in probe mode (grant all, logged).
   */
  approved?: ReadonlySet<string>;
  /**
   * Fired (synchronously, from the driver's capabilities callback) with the full
   * list the widget requested, so the UI can present a consent prompt. This is
   * the ADR-0006 chokepoint's observation hook — enforcement still happens here.
   */
  onCapabilitiesRequested?: (requested: RequestedCapability[]) => void;
  /** Called with every message crossing the bridge (for logging / probe mode). */
  onTraffic?: (dir: "in" | "out" | "dropped", msg: unknown) => void;
  /**
   * Called when the pump can't run at all (bad origin) or the rust driver ends
   * with a real error (not a teardown abort) — so the UI can show a banner
   * instead of a silently dead iframe.
   */
  onError?: (message: string) => void;
  /**
   * MSC4143 transport discovery for call widgets (see api.ts getRtcTransports).
   * The vendored rust machine (0.18) predates upstream #6791 and rejects the
   * `org.matrix.msc4515.get_rtc_transports` action as an unknown variant — so
   * the pump answers it directly when this provider is set. Without an answer,
   * Element Call falls back to ITS OWN configured SFU and splits the call.
   */
  rtcTransports?: () => Promise<unknown[]>;
  /**
   * Capabilities to offer the machine ON TOP of what the widget states in its
   * handshake — the ones the user approved during a runtime renegotiation.
   *
   * They have to be injected here because neither side will restate them. A
   * reloaded widget re-sends only its INITIAL list, and a LIVE widget refuses a
   * second handshake outright (matrix-widget-api `handleCapabilities`: "Capability
   * negotiation already completed"), so the machine would otherwise never hear
   * about a mid-session grant. The machine stores whatever this callback returns
   * verbatim — it does not intersect it with what the widget asked for — so a
   * superset is honored. Still filtered by `approved`: this widens what MAY be
   * granted, never what the user consented to.
   */
  capabilityExtras?: WidgetCaps;
  /**
   * The capability keys actually handed to the machine. The UI needs this to
   * tell "already granted, just confirm it" apart from "the machine has never
   * heard of this — the widget must be reloaded".
   */
  onCapabilitiesGranted?: (granted: ReadonlySet<string>) => void;
  /**
   * A running widget asked for more capabilities (MSC2974). Receives the raw
   * capability strings it sent; the pump has already acked the request.
   */
  onCapabilitiesRenegotiated?: (capabilities: string[]) => void;
  /**
   * The room's CURRENT state for one event type: every entry when `stateKey` is
   * null, else just that key's (or none). See {@link currentStateReads}: the
   * vendored machine answers state reads from the timeline instead.
   */
  readRoomState?: (eventType: string, stateKey: string | null) => Promise<unknown[]>;
}

/** Give up on {@link WidgetPumpOptions.readRoomState} after this long (then de-duplicate). */
export const STATE_READ_TIMEOUT_MS = 8_000;

const READ_EVENTS = "org.matrix.msc2876.read_events";

/**
 * State reads must return the room's CURRENT state — one event per (type,
 * state_key) — not its history. The vendored 0.18 machine answers
 * `read_events` with a `state_key` from `MatrixDriver::read_events`, i.e.
 * `/messages` backwards (newest first), so a widget gets every power-levels
 * event the room ever had, and join + the older invite for each member. Widgets
 * that fold the list in order end up with the OLDEST value (stale power levels,
 * members removed again by their old invite). Element answers these reads from
 * current room state (`readRoomState`), and so does the pump: the request still
 * goes through the machine (its capability check stays the one chokepoint), and
 * the pump swaps the events in a SUCCESSFUL reply for the current state, kept
 * to what the granted read capabilities allow. Without a provider, or when it
 * fails, the machine's own list is cut down to its newest event per key.
 *
 * Proper fix, upstream of this shim: in machine/mod.rs `process_read_event_request`,
 * send a `driver_req::ReadStateRequest` (MatrixDriver::read_state, current state)
 * when `request.state_key` is Some, instead of a `ReadEventsRequest`.
 */
export function newestPerStateKey(events: readonly unknown[]): unknown[] {
  const seen = new Set<string>();
  const out: unknown[] = [];
  for (const e of events) {
    const ev = e as { type?: unknown; state_key?: unknown } | null;
    if (typeof ev?.type !== "string" || typeof ev.state_key !== "string") {
      out.push(e);
      continue;
    }
    const k = JSON.stringify([ev.type, ev.state_key]);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(e);
  }
  return out;
}

/** May the widget read this state event, given the granted capability keys? */
export function stateReadAllowed(granted: ReadonlySet<string>, type: string, stateKey: string): boolean {
  return granted.has(`read:state:${type}`) || granted.has(`read:state:${type}#${stateKey}`);
}

/** What {@link runWidgetPump} hands back to its caller. */
export interface WidgetPump {
  /** Tear down listeners, abort the rust driver, free the FFI objects. */
  dispose: () => void;
  /**
   * Send a `notify_capabilities` toWidget message. The machine emits this itself
   * after a handshake; the pump needs to emit it too, for a renegotiation the
   * machine never saw (the widget blocks until it is told the outcome).
   */
  notifyCapabilities: (requested: readonly string[], approved: readonly string[]) => void;
}

/**
 * Wire an iframe to the rust widget driver. Returns a disposer that tears down
 * listeners and stops the recv loop.
 */
export function runWidgetPump(opts: WidgetPumpOptions): WidgetPump {
  const { ffi, room, widgetId, resolvedUrl, iframe, mode } = opts;
  const expectedOrigin = widgetOrigin(resolvedUrl);
  const postTarget = () => (mode === "strict" ? (expectedOrigin ?? "") : "*");

  // Strict mode needs a real origin to validate against; without one every
  // message would be silently dropped and the widget would hang forever. Fail
  // loudly instead of pumping into the void.
  if (mode === "strict" && !expectedOrigin) {
    opts.onError?.(`Widget URL has no usable origin: ${resolvedUrl}`);
    return { dispose: () => {}, notifyCapabilities: () => {} };
  }

  // `initAfterContentLoad: false` — ALWAYS. The rust machine reads this as "start
  // capability negotiation immediately" (widget/machine/mod.rs: `if
  // init_on_content_load { Vec::new() } else { negotiate_capabilities() }`), and
  // that is the only safe setting for a real-world widget host:
  //
  //  - The room-state flag it used to be derived from, `waitForIframeLoad`, means
  //    the OPPOSITE of what its name suggests (matrix-widget-api IWidget: "should
  //    the client initiate communication right after the iframe loads (default,
  //    true) or when the widget indicates it is ready (false)"). Marcade mapped it
  //    through unchanged, so the common case — a widget written by ANOTHER client
  //    (Element writes no flag at all ⇒ spec default `true`) — made us sit and wait
  //    for a `content_loaded` the widget never sends. Handshake dead, blank iframe.
  //  - Honoring it the other way round is no better: widgets built on
  //    matrix-js-sdk's `createRoomWidgetClient(…, sendContentLoaded = false)` (the
  //    hosted expenses widget) and the matrix-widget-toolkit ones never send
  //    `content_loaded` regardless of what the state event claims.
  //  - The race `content_loaded` exists to avoid — emitting `capabilities` before
  //    the widget's `message` listener is attached — is already solved better here
  //    by gating `startDriver()` on the widget's FIRST inbound message (see below).
  //  - A widget that DOES send `content_loaded` stays correct: the machine acks it
  //    and only re-negotiates while capabilities are still `Unset`.
  const { driver, handle } = ffi.makeWidgetDriver({
    widgetId,
    initAfterContentLoad: false,
    rawUrl: resolvedUrl,
  });

  let stopped = false;
  let started = false;
  // Pump-vouched capabilities the widget asked for (see PUMP_CAPABILITIES).
  let pumpCaps: RequestedCapability[] = [];
  // Read capability keys handed to the machine (see stateReadAllowed).
  let grantedKeys: ReadonlySet<string> = NONE;
  // In-flight state reads by request id: their replies get current state.
  const stateReads = new Map<string, { type: string; stateKey: string | null }>();
  // Aborts the rust driver's run() on teardown so a React StrictMode remount
  // (dev double-invoke of the effect) doesn't leave the first driver running —
  // two live drivers over one iframe was the "FnOnce called more than once"
  // crash (G6). run() takes an AbortSignal; abort() ends it cleanly.
  const controller = new AbortController();

  // Start the rust driver AND the recv loop concurrently. driver.run() runs for
  // the widget's lifetime and does not resolve, so the recv loop must not be
  // chained after it (that was a deadlock) — run both in parallel, as aurora does.
  //
  // WHEN to start is the subtle part (N1 + the cached-load race). The machine's
  // one-shot `capabilities` request is emitted the moment the driver runs; if it
  // reaches the iframe before the widget document has attached its own `message`
  // listener, it is dropped and the handshake hangs forever — which the
  // matrix-widget-toolkit surfaces as its (misleading) "Mobile clients are not
  // supported" screen. Gating on the iframe `load` event is NOT enough: a cached
  // bundle fires `load` before the widget's JS runs and starts listening, so the
  // request still races ahead of the listener (only ever failing on the 2nd open,
  // once the bundle is warm). Waiting for `content_loaded` is not an option
  // either — most widgets never send it (see the note above the driver).
  //
  // Instead, start on the widget's FIRST inbound message. Any message proves its
  // listener is live; toolkit widgets send `supported_api_versions` as soon as
  // their API starts, so this fires promptly. A timeout fallback covers widgets
  // that stay silent until spoken to. Declared as a hoisted function so the
  // message handler below can call it before its lexical position.
  function startDriver() {
    if (started || stopped) return;
    started = true;
    clearTimeout(startFallback);
    void driver.run(room, { acquireCapabilities }, { signal: controller.signal }).catch((e) => {
      // Teardown aborts are expected and quiet; a real driver failure must
      // surface — a silently dead pump looks like a frozen widget.
      if (!stopped) opts.onError?.(String((e as Error)?.message ?? e));
    });
    void pumpOut();
  }

  // Request ids of `notify_capabilities` messages the PUMP sent. The widget acks
  // them like any toWidget request, but the machine never issued them, so its
  // response must be swallowed rather than forwarded (an unknown request id in
  // the machine is at best a logged error).
  const ownRequestIds = new Set<string>();
  let notifySeq = 0;

  const notifyCapabilities = (requested: readonly string[], approved: readonly string[]) => {
    const requestId = `marcade-notify-caps-${++notifySeq}-${Date.now().toString(36)}`;
    ownRequestIds.add(requestId);
    const message = {
      api: "toWidget",
      widgetId,
      requestId,
      action: NOTIFY_CAPABILITIES,
      data: { requested: [...requested], approved: [...approved] },
    };
    opts.onTraffic?.("out", message);
    iframe.contentWindow?.postMessage(message, postTarget());
  };

  // iframe -> driver
  const onMessage = (event: MessageEvent) => {
    if (event.source !== iframe.contentWindow) return; // not from our widget
    const trusted = isTrustedOrigin(event.origin, expectedOrigin);
    if (!trusted && mode === "strict") {
      opts.onTraffic?.("dropped", { origin: event.origin, data: event.data });
      return; // strict: drop untrusted-origin messages
    }
    // First trusted message from the widget ⇒ its listener is attached; safe to
    // start the driver (and emit the capabilities request) without racing it.
    if (!started) startDriver();
    opts.onTraffic?.("in", event.data);
    // The widget's answer to the machine's `capabilities` request: remember the
    // entries the machine will drop but the pump vouches for (PUMP_CAPABILITIES).
    const reply = event.data as { api?: string; action?: string; response?: { capabilities?: unknown } } | null;
    if (reply?.api === "toWidget" && reply.action === "capabilities" && Array.isArray(reply.response?.capabilities)) {
      pumpCaps = listPumpCapabilities(reply.response.capabilities.filter((c): c is string => typeof c === "string"));
    }
    // MSC4515 shim: answer RTC transport discovery here — the 0.18 machine
    // would reject the action as an unknown variant (see rtcTransports docs).
    // Consent gate (ADR 0006): the shim bypasses the machine's capability
    // chokepoint, so it must not hand out homeserver RTC config before the
    // user approved the widget — answered only in probe mode or once the
    // strict-mode pump runs with a non-empty approved set (i.e. after the
    // consent pass). Pre-consent requests get an error; call widgets re-probe
    // on the post-consent pump run.
    const msg = event.data as { api?: string; action?: string; requestId?: string } | null;
    // The widget's ack for a notify_capabilities WE sent — never the machine's.
    if (msg?.api === "toWidget" && msg.requestId && ownRequestIds.has(msg.requestId)) {
      ownRequestIds.delete(msg.requestId);
      return;
    }
    // MSC2974 renegotiation: ack right away (the widget's transport times the
    // request out otherwise), then hand the strings up for a consent decision.
    // Never forwarded — the machine would answer "unknown action" and the widget
    // would see two replies to one request.
    if (msg?.api === "fromWidget" && msg.action === RENEGOTIATE_CAPABILITIES) {
      const ack = { ...(event.data as Record<string, unknown>), response: {} };
      opts.onTraffic?.("out", ack);
      iframe.contentWindow?.postMessage(ack, postTarget());
      const asked = (event.data as { data?: { capabilities?: unknown } } | null)?.data?.capabilities;
      opts.onCapabilitiesRenegotiated?.(
        Array.isArray(asked) ? asked.filter((c): c is string => typeof c === "string") : [],
      );
      return;
    }
    if (msg?.api === "fromWidget" && msg.action === "org.matrix.msc4515.get_rtc_transports" && opts.rtcTransports) {
      const target = postTarget();
      const consented = mode === "probe" || (opts.approved?.size ?? 0) > 0;
      void (consented
        ? opts
            .rtcTransports()
            .then((transports) => ({ rtc_transports: transports }))
            .catch(() => ({ error: { message: "transport discovery failed" } }))
        : Promise.resolve({ error: { message: "not authorized before capability consent" } })
      ).then((response) => {
        const reply = { ...(event.data as Record<string, unknown>), response };
        opts.onTraffic?.("out", reply);
        iframe.contentWindow?.postMessage(reply, target);
      });
      return; // handled — don't forward to the machine
    }
    // Actions the machine rejects as unknown variants, answered here, each only
    // once its pump-vouched capability is approved.
    const pumpAnswer = (cap: string, answer: () => Record<string, unknown>) => {
      const allowed = mode === "probe" || !!opts.approved?.has(pumpCapabilityKey(cap));
      const response = allowed ? answer() : { error: { message: `${cap} not approved` } };
      const reply = { ...(event.data as Record<string, unknown>), response };
      opts.onTraffic?.("out", reply);
      iframe.contentWindow?.postMessage(reply, mode === "strict" ? (expectedOrigin ?? "") : "*");
    };
    // MSC2931 navigate: only matrix.to links (opened in a new tab; this Player
    // has no room view to switch to) — never an arbitrary URL a widget hands us.
    if (msg?.api === "fromWidget" && msg.action === NAVIGATE_CAPABILITY) {
      const uri = (event.data as { data?: { uri?: unknown } }).data?.uri;
      pumpAnswer(NAVIGATE_CAPABILITY, () => {
        if (typeof uri !== "string" || !uri.startsWith("https://matrix.to/#/")) {
          return { error: { message: "only matrix.to links can be opened" } };
        }
        window.open(uri, "_blank", "noopener,noreferrer");
        return {};
      });
      return;
    }
    if (msg?.api === "fromWidget" && msg.action === "set_always_on_screen") {
      pumpAnswer(ALWAYS_ON_SCREEN_CAPABILITY, () => ({ success: true }));
      return;
    }
    // A state read: remember it, so its reply can carry current state.
    if (msg?.api === "fromWidget" && msg.action === READ_EVENTS && msg.requestId) {
      const d = (event.data as { data?: { type?: unknown; state_key?: unknown } }).data;
      if (typeof d?.type === "string" && (typeof d.state_key === "string" || d.state_key === true)) {
        stateReads.set(msg.requestId, { type: d.type, stateKey: d.state_key === true ? null : d.state_key });
      }
    }
    // Widget-supplied data: JSON.stringify can throw (circular/BigInt) and
    // handle.send can reject — neither may kill the window message listener.
    try {
      void handle.send(JSON.stringify(event.data)).catch((e) => {
        opts.onTraffic?.("dropped", { reason: String(e), data: event.data });
      });
    } catch (e) {
      opts.onTraffic?.("dropped", { reason: String(e) });
    }
  };
  window.addEventListener("message", onMessage);

  // driver -> iframe
  const pumpOut = async () => {
    try {
      for (let next = await handle.recv(); next !== undefined && !stopped; next = await handle.recv()) {
        const target = mode === "strict" ? (expectedOrigin ?? "") : "*";
        try {
          const parsed = JSON.parse(next) as Record<string, unknown>;
          // Shims, part 2: the widget probes supported_api_versions before it
          // uses either MSC — and for MSC2974 the probe is a hard gate, not an
          // optimization (see MSC2974_VERSION). Advertise what the PUMP answers
          // on top of what the 0.18 machine knows.
          if (parsed?.action === "supported_api_versions") {
            const versions = (parsed.response as { supported_versions?: unknown[] } | undefined)
              ?.supported_versions;
            if (Array.isArray(versions)) {
              if (!versions.includes(MSC2974_VERSION)) versions.push(MSC2974_VERSION);
              if (opts.rtcTransports && !versions.includes(MSC4515_VERSION)) {
                versions.push(MSC4515_VERSION);
              }
            }
          }
          // Pump-vouched capabilities, part 2: the machine left them out of its
          // `notify_capabilities`; add them back (approved only with consent).
          if (parsed?.api === "toWidget" && parsed.action === "notify_capabilities" && pumpCaps.length > 0) {
            const data = parsed.data as { requested?: unknown[]; approved?: unknown[] } | undefined;
            for (const c of pumpCaps) {
              const raw = c.key.slice("pump:".length);
              if (Array.isArray(data?.requested) && !data.requested.includes(raw)) data.requested.push(raw);
              const granted = mode === "probe" || !!opts.approved?.has(pumpCapabilityKey(raw));
              if (granted && Array.isArray(data?.approved) && !data.approved.includes(raw)) data.approved.push(raw);
            }
          }
          if (
            parsed?.api === "fromWidget" &&
            parsed.action === READ_EVENTS &&
            typeof parsed.requestId === "string" &&
            stateReads.has(parsed.requestId)
          ) {
            const read = stateReads.get(parsed.requestId)!;
            stateReads.delete(parsed.requestId);
            const response = parsed.response as { events?: unknown[] } | undefined;
            if (Array.isArray(response?.events)) {
              response.events = await currentState(read, response.events);
              if (stopped) return;
            }
          }
          opts.onTraffic?.("out", parsed);
          iframe.contentWindow?.postMessage(parsed, target);
        } catch {
          opts.onTraffic?.("dropped", next);
        }
      }
    } catch {
      // recv() rejected — typically the handle was torn down on dispose. Quiet.
    }
  };

  // See newestPerStateKey: current state for a state read the machine allowed.
  const currentState = async (
    read: { type: string; stateKey: string | null },
    fromMachine: unknown[],
  ): Promise<unknown[]> => {
    if (!opts.readRoomState) return newestPerStateKey(fromMachine);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const events = await Promise.race([
        opts.readRoomState(read.type, read.stateKey),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("state read timed out")), STATE_READ_TIMEOUT_MS);
        }),
      ]);
      return events.filter((e) => {
        const ev = e as { type?: unknown; state_key?: unknown } | null;
        return (
          ev?.type === read.type &&
          typeof ev.state_key === "string" &&
          (read.stateKey === null || ev.state_key === read.stateKey) &&
          stateReadAllowed(grantedKeys, ev.type, ev.state_key)
        );
      });
    } catch (e) {
      opts.onTraffic?.("dropped", { reason: `current state read failed: ${String(e)}` });
      return newestPerStateKey(fromMachine);
    } finally {
      clearTimeout(timer);
    }
  };

  // The single ADR-0006 capability chokepoint. The rust FFI calls this
  // synchronously with the structured WidgetCapabilities the widget requested and
  // expects the (filtered) same shape back — so consent cannot be awaited here;
  // strict mode grants only the pre-approved subset, probe mode grants all.
  const acquireCapabilities = (c: unknown): unknown => {
    // What the widget asks for now, plus anything the user approved during an
    // earlier runtime renegotiation (see capabilityExtras) — the widget will not
    // restate those, and the machine only ever learns capabilities here.
    const asked = c as WidgetCaps;
    const caps = opts.capabilityExtras ? mergeCaps(asked, opts.capabilityExtras) : asked;
    opts.onCapabilitiesRequested?.([...listRequestedCapabilities(asked), ...pumpCaps]);
    if (mode === "probe") {
      grantedKeys = allCapabilityKeys(caps);
      opts.onCapabilitiesGranted?.(grantedKeys);
      return caps; // grant all, caller logs (post-M1)
    }
    const granted = filterCapabilities(caps, opts.approved ?? NONE);
    grantedKeys = allCapabilityKeys(granted);
    opts.onCapabilitiesGranted?.(grantedKeys);
    return granted;
  };

  // Fallback: if the widget never sends an opening message (unusual), start
  // shortly after its document has LOADED so we don't hang on the first-message
  // gate. Counted from `load`, not from mount: a fixed timer from mount fired
  // while a large bundle (NeoBoard from marcade.store) was still downloading,
  // the one-shot `capabilities` request reached no listener, and the widget sat
  // on "Loading…" forever (#5). The long cap covers an iframe whose `load` we
  // missed (already fired) or that never comes.
  let startFallback = setTimeout(startDriver, FALLBACK_CAP_MS);
  const onIframeLoad = () => {
    clearTimeout(startFallback);
    startFallback = setTimeout(startDriver, FALLBACK_AFTER_LOAD_MS);
  };
  iframe.addEventListener("load", onIframeLoad, { once: true });

  let disposed = false;
  const dispose = () => {
    if (disposed) return; // idempotent — StrictMode may dispose more than once
    disposed = true;
    stopped = true;
    clearTimeout(startFallback);
    iframe.removeEventListener("load", onIframeLoad);
    controller.abort();
    window.removeEventListener("message", onMessage);
    // Free the rust-side objects so a remount starts from a clean slate.
    try {
      (driver as { uniffiDestroy?: () => void }).uniffiDestroy?.();
    } catch {
      /* already freed */
    }
    try {
      (handle as { uniffiDestroy?: () => void }).uniffiDestroy?.();
    } catch {
      /* already freed */
    }
  };

  return { dispose, notifyCapabilities };
}
