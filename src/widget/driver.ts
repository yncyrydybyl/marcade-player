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
  listRequestedCapabilities,
  type Mode,
  type RequestedCapability,
  type WidgetCaps,
} from "./capabilities";

const NONE: ReadonlySet<string> = new Set();

export interface WidgetPumpOptions {
  ffi: Ffi;
  room: RoomInterface;
  widgetId: string;
  /** Resolved widget URL (placeholders already substituted, see template.ts). */
  resolvedUrl: string;
  initAfterContentLoad: boolean;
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
}

/**
 * Wire an iframe to the rust widget driver. Returns a disposer that tears down
 * listeners and stops the recv loop.
 */
export function runWidgetPump(opts: WidgetPumpOptions): () => void {
  const { ffi, room, widgetId, resolvedUrl, initAfterContentLoad, iframe, mode } = opts;
  const expectedOrigin = widgetOrigin(resolvedUrl);

  const { driver, handle } = ffi.makeWidgetDriver({
    widgetId,
    initAfterContentLoad,
    rawUrl: resolvedUrl,
  });

  let stopped = false;
  // Aborts the rust driver's run() on teardown so a React StrictMode remount
  // (dev double-invoke of the effect) doesn't leave the first driver running —
  // two live drivers over one iframe was the "FnOnce called more than once"
  // crash (G6). run() takes an AbortSignal; abort() ends it cleanly.
  const controller = new AbortController();

  // iframe -> driver
  const onMessage = (event: MessageEvent) => {
    if (event.source !== iframe.contentWindow) return; // not from our widget
    const trusted = isTrustedOrigin(event.origin, expectedOrigin);
    if (!trusted && mode === "strict") {
      opts.onTraffic?.("dropped", { origin: event.origin, data: event.data });
      return; // strict: drop untrusted-origin messages
    }
    opts.onTraffic?.("in", event.data);
    void handle.send(JSON.stringify(event.data));
  };
  window.addEventListener("message", onMessage);

  // driver -> iframe
  const pumpOut = async () => {
    try {
      for (let next = await handle.recv(); next !== undefined && !stopped; next = await handle.recv()) {
        const target = mode === "strict" ? (expectedOrigin ?? "") : "*";
        try {
          const parsed = JSON.parse(next);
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
    opts.onCapabilitiesRequested?.(listRequestedCapabilities(caps));
    if (mode === "probe") return caps; // grant all, caller logs (post-M1)
    return filterCapabilities(caps, opts.approved ?? NONE);
  };

  // Start the rust driver AND the recv loop concurrently. driver.run() runs for
  // the widget's lifetime and does not resolve, so the recv loop must not be
  // chained after it (that was a deadlock) — run both in parallel, as aurora does.
  //
  // Gate the start on the iframe `load` event (N1). The machine's one-shot
  // `capabilities` request is emitted as soon as the driver runs; if that happens
  // before the widget document has loaded and attached its own `message` listener
  // (toolkit widgets set `waitForIframeLoad:false` and never send
  // `content_loaded`), the request is delivered into a not-yet-listening document
  // and dropped, hanging the handshake forever. The reference client only sends
  // capabilities after the iframe load event; do the same. Our own `message`
  // listener is already attached above, so no early widget→driver message is lost.
  let started = false;
  const startDriver = () => {
    if (started || stopped) return;
    started = true;
    void driver.run(room, { acquireCapabilities }, { signal: controller.signal }).catch(() => {
      // Rejects when aborted on teardown (or the driver ends). Nothing to do.
    });
    void pumpOut();
  };
  iframe.addEventListener("load", startDriver, { once: true });
  // Fallback in case `load` already fired (cross-origin readyState is unreadable)
  // or never fires — start anyway so we never hang waiting for the gate.
  const startFallback = setTimeout(startDriver, 3000);

  let disposed = false;
  return () => {
    if (disposed) return; // idempotent — StrictMode may dispose more than once
    disposed = true;
    stopped = true;
    clearTimeout(startFallback);
    iframe.removeEventListener("load", startDriver);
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
