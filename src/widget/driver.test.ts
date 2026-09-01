import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runWidgetPump } from "./driver";
import type { Ffi } from "../matrix/ffi";

/**
 * Pump lifecycle contract (mocked FFI, no wasm):
 * - G6: teardown aborts driver.run + frees the FFI objects, idempotently, so a
 *   React StrictMode remount doesn't leave two live drivers ("FnOnce called more
 *   than once").
 * - N1 / cached-load race: driver.run (which emits the one-shot `capabilities`
 *   request) is deferred until the widget's FIRST inbound message — proof its
 *   `message` listener is attached — so the request isn't dropped into a
 *   not-yet-listening document. A cached bundle fires iframe `load` before its JS
 *   runs, so `load` is NOT a safe gate; the first widget message is. A timeout
 *   fallback covers a widget that never speaks first.
 */
describe("runWidgetPump lifecycle", () => {
  const winListeners: Record<string, Set<EventListener>> = {};

  beforeEach(() => {
    vi.useFakeTimers();
    (globalThis as unknown as { window: unknown }).window = {
      addEventListener: (t: string, fn: EventListener) => (winListeners[t] ??= new Set()).add(fn),
      removeEventListener: (t: string, fn: EventListener) => winListeners[t]?.delete(fn),
    };
  });
  afterEach(() => {
    for (const k of Object.keys(winListeners)) delete winListeners[k];
    delete (globalThis as unknown as { window?: unknown }).window;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function startPump() {
    const runSignals: (AbortSignal | undefined)[] = [];
    const driver = {
      run: vi.fn((_room: unknown, _caps: unknown, opts?: { signal: AbortSignal }) => {
        runSignals.push(opts?.signal);
        return new Promise<void>(() => {}); // never resolves (widget lifetime)
      }),
      uniffiDestroy: vi.fn(),
    };
    const handle = {
      send: vi.fn(async () => {}),
      recv: vi.fn(() => new Promise<string | undefined>(() => {})),
      uniffiDestroy: vi.fn(),
    };
    const ffi = { makeWidgetDriver: vi.fn(() => ({ driver, handle })) } as unknown as Ffi;
    const iframe = {
      contentWindow: {},
      addEventListener: () => {},
      removeEventListener: () => {},
    } as unknown as HTMLIFrameElement;
    // Simulate the widget posting its first message (e.g. supported_api_versions)
    // from its own origin — this is what proves its listener is attached.
    const fireMessage = () =>
      winListeners.message?.forEach((fn) =>
        fn({
          source: (iframe as unknown as { contentWindow: unknown }).contentWindow,
          origin: "https://widget.example",
          data: { api: "fromWidget", action: "supported_api_versions" },
        } as unknown as MessageEvent),
      );
    const dispose = runWidgetPump({
      ffi,
      room: {},
      widgetId: "w",
      resolvedUrl: "https://widget.example/",
      initAfterContentLoad: false,
      iframe,
      mode: "strict",
    });
    return { driver, handle, dispose, runSignals, fireMessage };
  }

  it("attaches the message listener immediately but defers driver.run until the widget's first message", () => {
    const { driver, runSignals, fireMessage } = startPump();
    expect(winListeners.message?.size).toBe(1); // listening early — no dropped message
    expect(driver.run).not.toHaveBeenCalled(); // gated on the widget speaking first
    fireMessage();
    expect(driver.run).toHaveBeenCalledTimes(1);
    expect(runSignals[0]).toBeInstanceOf(AbortSignal);
    expect(runSignals[0]!.aborted).toBe(false);
  });

  it("starts the driver only once even if the widget sends several messages", () => {
    const { driver, fireMessage } = startPump();
    fireMessage();
    fireMessage();
    expect(driver.run).toHaveBeenCalledTimes(1);
  });

  it("falls back to starting after a timeout if the widget never speaks first", () => {
    const { driver } = startPump();
    expect(driver.run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(3000);
    expect(driver.run).toHaveBeenCalledTimes(1);
  });

  it("aborts + frees the FFI objects on dispose, idempotently", () => {
    const { driver, handle, dispose, runSignals, fireMessage } = startPump();
    fireMessage();
    dispose();
    expect(runSignals[0]!.aborted).toBe(true);
    expect(winListeners.message?.size ?? 0).toBe(0);
    expect(driver.uniffiDestroy).toHaveBeenCalledTimes(1);
    expect(handle.uniffiDestroy).toHaveBeenCalledTimes(1);
    dispose(); // idempotent
    expect(driver.uniffiDestroy).toHaveBeenCalledTimes(1);
  });

  it("does not start the driver if disposed before the widget speaks", () => {
    const { driver, dispose, fireMessage } = startPump();
    dispose();
    fireMessage();
    vi.advanceTimersByTime(3000);
    expect(driver.run).not.toHaveBeenCalled();
  });
});
