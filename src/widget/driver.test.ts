import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runWidgetPump } from "./driver";
import type { Ffi } from "../matrix/ffi";

/**
 * G6: the pump must tear down cleanly so a React StrictMode remount (dev
 * double-invoke of the mount effect) doesn't leave the first rust driver running
 * — two live drivers over one iframe was the "FnOnce called more than once"
 * crash. We assert the lifecycle contract here (mocked FFI, no wasm): run() gets
 * an AbortSignal, dispose aborts it + frees the FFI objects, and dispose is
 * idempotent.
 */
describe("runWidgetPump lifecycle (StrictMode-safe teardown)", () => {
  const listeners: Record<string, Set<EventListener>> = {};

  beforeEach(() => {
    (globalThis as unknown as { window: unknown }).window = {
      addEventListener: (t: string, fn: EventListener) => (listeners[t] ??= new Set()).add(fn),
      removeEventListener: (t: string, fn: EventListener) => listeners[t]?.delete(fn),
    };
  });
  afterEach(() => {
    for (const k of Object.keys(listeners)) delete listeners[k];
    delete (globalThis as unknown as { window?: unknown }).window;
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
    const iframe = { contentWindow: {} } as unknown as HTMLIFrameElement;
    const dispose = runWidgetPump({
      ffi,
      room: {},
      widgetId: "w",
      resolvedUrl: "https://widget.example/",
      initAfterContentLoad: false,
      iframe,
      mode: "strict",
    });
    return { driver, handle, dispose, runSignals };
  }

  it("passes an AbortSignal to run and aborts + frees the FFI objects on dispose", () => {
    const { driver, handle, dispose, runSignals } = startPump();
    expect(driver.run).toHaveBeenCalledTimes(1);
    expect(runSignals[0]).toBeInstanceOf(AbortSignal);
    expect(runSignals[0]!.aborted).toBe(false);
    expect(listeners.message?.size).toBe(1);

    dispose();
    expect(runSignals[0]!.aborted).toBe(true);
    expect(listeners.message?.size ?? 0).toBe(0);
    expect(driver.uniffiDestroy).toHaveBeenCalledTimes(1);
    expect(handle.uniffiDestroy).toHaveBeenCalledTimes(1);
  });

  it("dispose is idempotent (StrictMode may dispose more than once)", () => {
    const { driver, handle, dispose } = startPump();
    dispose();
    dispose();
    expect(driver.uniffiDestroy).toHaveBeenCalledTimes(1);
    expect(handle.uniffiDestroy).toHaveBeenCalledTimes(1);
  });
});
