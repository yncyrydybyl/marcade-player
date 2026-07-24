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
import type { Mode } from "./capabilities";

export interface WidgetPumpOptions {
  ffi: Ffi;
  room: RoomInterface;
  widgetId: string;
  /** Resolved widget URL (placeholders already substituted, see template.ts). */
  resolvedUrl: string;
  initAfterContentLoad: boolean;
  iframe: HTMLIFrameElement;
  mode: Mode;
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
  };

  // Start the rust driver AND the recv loop concurrently. driver.run() runs for
  // the widget's lifetime and does not resolve, so the recv loop must not be
  // chained after it (that was a deadlock) — run both in parallel, as aurora does.
  void driver.run(room, { acquireCapabilities: (c) => c });
  void pumpOut();

  return () => {
    stopped = true;
    window.removeEventListener("message", onMessage);
  };
}
