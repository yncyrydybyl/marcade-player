import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runWidgetPump } from "./driver";
import type { Ffi } from "../matrix/ffi";

/**
 * Pump lifecycle contract (mocked FFI, no wasm):
 * - G6: teardown aborts driver.run + frees the FFI objects, idempotently, so a
 *   React StrictMode remount doesn't leave two live drivers ("FnOnce called more
 *   than once").
 * - N1: driver.run is deferred until the iframe `load` event so the one-shot
 *   `capabilities` request isn't dropped into a not-yet-listening widget document
 *   (with a timeout fallback if load never fires).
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
    const iframeListeners: Record<string, Set<EventListener>> = {};
    const iframe = {
      contentWindow: {},
      addEventListener: (t: string, fn: EventListener) => (iframeListeners[t] ??= new Set()).add(fn),
      removeEventListener: (t: string, fn: EventListener) => iframeListeners[t]?.delete(fn),
    } as unknown as HTMLIFrameElement;
    const fireLoad = () => iframeListeners.load?.forEach((fn) => (fn as () => void)());
    const dispose = runWidgetPump({
      ffi,
      room: {},
      widgetId: "w",
      resolvedUrl: "https://widget.example/",
      initAfterContentLoad: false,
      iframe,
      mode: "strict",
    });
    return { driver, handle, dispose, runSignals, fireLoad };
  }

  it("attaches the message listener immediately but defers driver.run until iframe load", () => {
    const { driver, runSignals, fireLoad } = startPump();
    expect(winListeners.message?.size).toBe(1); // listening early — no dropped message
    expect(driver.run).not.toHaveBeenCalled(); // gated on load
    fireLoad();
    expect(driver.run).toHaveBeenCalledTimes(1);
    expect(runSignals[0]).toBeInstanceOf(AbortSignal);
    expect(runSignals[0]!.aborted).toBe(false);
  });

  it("falls back to starting after a timeout if load never fires", () => {
    const { driver } = startPump();
    expect(driver.run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(3000);
    expect(driver.run).toHaveBeenCalledTimes(1);
  });

  it("aborts + frees the FFI objects on dispose, idempotently", () => {
    const { driver, handle, dispose, runSignals, fireLoad } = startPump();
    fireLoad();
    dispose();
    expect(runSignals[0]!.aborted).toBe(true);
    expect(winListeners.message?.size ?? 0).toBe(0);
    expect(driver.uniffiDestroy).toHaveBeenCalledTimes(1);
    expect(handle.uniffiDestroy).toHaveBeenCalledTimes(1);
    dispose(); // idempotent
    expect(driver.uniffiDestroy).toHaveBeenCalledTimes(1);
  });

  it("does not start the driver if disposed before load fires", () => {
    const { driver, dispose, fireLoad } = startPump();
    dispose();
    fireLoad();
    vi.advanceTimersByTime(3000);
    expect(driver.run).not.toHaveBeenCalled();
  });
});
