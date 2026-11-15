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
  filterCapabilities,
  listPumpCapabilities,
  listRequestedCapabilities,
  ALWAYS_ON_SCREEN_CAPABILITY,
  NAVIGATE_CAPABILITY,
  pumpCapabilityKey,
  type Mode,
  type RequestedCapability,
  type WidgetCaps,
} from "./capabilities";

const NONE: ReadonlySet<string> = new Set();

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
}

/**
 * Wire an iframe to the rust widget driver. Returns a disposer that tears down
 * listeners and stops the recv loop.
 */
export function runWidgetPump(opts: WidgetPumpOptions): () => void {
  const { ffi, room, widgetId, resolvedUrl, iframe, mode } = opts;
  const expectedOrigin = widgetOrigin(resolvedUrl);

  // Strict mode needs a real origin to validate against; without one every
  // message would be silently dropped and the widget would hang forever. Fail
  // loudly instead of pumping into the void.
  if (mode === "strict" && !expectedOrigin) {
    opts.onError?.(`Widget URL has no usable origin: ${resolvedUrl}`);
    return () => {};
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
    const msg = event.data as { api?: string; action?: string } | null;
    if (msg?.api === "fromWidget" && msg.action === "org.matrix.msc4515.get_rtc_transports" && opts.rtcTransports) {
      const target = mode === "strict" ? (expectedOrigin ?? "") : "*";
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
          // MSC4515 shim, part 2: the widget probes supported_api_versions
          // BEFORE trying get_rtc_transports — advertise the MSC the pump
          // answers itself (the 0.18 machine doesn't know it).
          if (opts.rtcTransports && parsed?.action === "supported_api_versions") {
            const versions = (parsed.response as { supported_versions?: unknown[] } | undefined)
              ?.supported_versions;
            if (Array.isArray(versions) && !versions.includes("org.matrix.msc4515")) {
              versions.push("org.matrix.msc4515");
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

  // The single ADR-0006 capability chokepoint. The rust FFI calls this
  // synchronously with the structured WidgetCapabilities the widget requested and
  // expects the (filtered) same shape back — so consent cannot be awaited here;
  // strict mode grants only the pre-approved subset, probe mode grants all.
  const acquireCapabilities = (c: unknown): unknown => {
    const caps = c as WidgetCaps;
    opts.onCapabilitiesRequested?.([...listRequestedCapabilities(caps), ...pumpCaps]);
    if (mode === "probe") return caps; // grant all, caller logs (post-M1)
    return filterCapabilities(caps, opts.approved ?? NONE);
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
  return () => {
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
}
