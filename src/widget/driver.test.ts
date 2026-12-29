import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FALLBACK_AFTER_LOAD_MS,
  FALLBACK_CAP_MS,
  STATE_READ_TIMEOUT_MS,
  newestPerStateKey,
  runWidgetPump,
} from "./driver";
import { capsFromStrings } from "./capabilities";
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
 *   fallback covers a widget that never speaks first — counted from `load`, so
 *   a slow download (#5) can't fire it before the widget listens.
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
    const fireLoad = () => iframeListeners.load?.forEach((fn) => fn(new Event("load")));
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
    const { dispose } = runWidgetPump({
      ffi,
      room: {},
      widgetId: "w",
      resolvedUrl: "https://widget.example/",
      iframe,
      mode: "strict",
    });
    return { driver, handle, dispose, runSignals, fireMessage, fireLoad, iframeListeners, ffi };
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

  it("never gates the handshake on content_loaded", () => {
    // Regression: `initAfterContentLoad` used to be derived from the widget
    // event's `waitForIframeLoad`, whose spec meaning is the inverse of its name
    // — so an Element-written widget (flag absent ⇒ spec default true) made the
    // machine wait for a `content_loaded` that widgets like the hosted expenses
    // one never send, and the iframe stayed blank forever.
    const { ffi } = startPump();
    expect(ffi.makeWidgetDriver).toHaveBeenCalledWith(
      expect.objectContaining({ initAfterContentLoad: false }),
    );
  });

  it("starts the driver only once even if the widget sends several messages", () => {
    const { driver, fireMessage } = startPump();
    fireMessage();
    fireMessage();
    expect(driver.run).toHaveBeenCalledTimes(1);
  });

  it("falls back to starting shortly after the iframe loaded if the widget never speaks first", () => {
    const { driver, fireLoad } = startPump();
    fireLoad();
    vi.advanceTimersByTime(FALLBACK_AFTER_LOAD_MS - 1);
    expect(driver.run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(driver.run).toHaveBeenCalledTimes(1);
  });

  it("does not fire the fallback while a slow bundle is still loading (#5)", () => {
    // NeoBoard from marcade.store took longer than the old fixed 3 s timer: the
    // capabilities request went out before the widget listened and was lost.
    const { driver, fireLoad, fireMessage } = startPump();
    vi.advanceTimersByTime(10_000);
    expect(driver.run).not.toHaveBeenCalled();
    fireLoad();
    fireMessage(); // the widget's first message, right after its document loaded
    expect(driver.run).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(FALLBACK_CAP_MS);
    expect(driver.run).toHaveBeenCalledTimes(1);
  });

  it("starts at the latest after the cap if load never arrives", () => {
    const { driver } = startPump();
    vi.advanceTimersByTime(FALLBACK_CAP_MS);
    expect(driver.run).toHaveBeenCalledTimes(1);
  });

  it("aborts + frees the FFI objects on dispose, idempotently", () => {
    const { driver, handle, dispose, runSignals, fireMessage, iframeListeners } = startPump();
    fireMessage();
    dispose();
    expect(runSignals[0]!.aborted).toBe(true);
    expect(winListeners.message?.size ?? 0).toBe(0);
    expect(iframeListeners.load?.size ?? 0).toBe(0);
    expect(driver.uniffiDestroy).toHaveBeenCalledTimes(1);
    expect(handle.uniffiDestroy).toHaveBeenCalledTimes(1);
    dispose(); // idempotent
    expect(driver.uniffiDestroy).toHaveBeenCalledTimes(1);
  });

  it("does not start the driver if disposed before the widget speaks", () => {
    const { driver, dispose, fireMessage } = startPump();
    dispose();
    fireMessage();
    vi.advanceTimersByTime(FALLBACK_CAP_MS);
    expect(driver.run).not.toHaveBeenCalled();
  });
});

/**
 * MSC4515 shim contract (see rtcTransports docs in driver.ts):
 * - Inbound: `org.matrix.msc4515.get_rtc_transports` is answered by the pump
 *   itself via postMessage (never forwarded to the 0.18 machine, which would
 *   reject it as an unknown variant) — but ONLY once consent exists: probe
 *   mode, or a strict pump re-run with a non-empty approved set. Pre-consent
 *   the reply is an error and the transports provider is never invoked (the
 *   shim bypasses the ADR-0006 chokepoint, so it must not leak homeserver RTC
 *   config early).
 * - Outbound: the machine's `supported_api_versions` response gets
 *   "org.matrix.msc4515" appended (once) so widgets probe the action at all.
 */
describe("runWidgetPump MSC4515 shim", () => {
  const winListeners: Record<string, Set<EventListener>> = {};
  const WIDGET_ORIGIN = "https://widget.example";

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

  type PumpOpts = Parameters<typeof runWidgetPump>[0];

  function startPump(overrides: {
    mode?: PumpOpts["mode"];
    approved?: PumpOpts["approved"];
    rtcTransports?: PumpOpts["rtcTransports"];
    capabilityExtras?: PumpOpts["capabilityExtras"];
    onCapabilitiesRenegotiated?: PumpOpts["onCapabilitiesRenegotiated"];
    onCapabilitiesGranted?: PumpOpts["onCapabilitiesGranted"];
    /** JSON strings handle.recv() yields in order; afterwards it hangs. */
    recvQueue?: string[];
  } = {}) {
    const driver = {
      run: vi.fn(() => new Promise<void>(() => {})), // never resolves (widget lifetime)
      uniffiDestroy: vi.fn(),
    };
    const recvQueue = [...(overrides.recvQueue ?? [])];
    const handle = {
      send: vi.fn(async () => {}),
      recv: vi.fn(() =>
        recvQueue.length > 0
          ? Promise.resolve<string | undefined>(recvQueue.shift())
          : new Promise<string | undefined>(() => {}),
      ),
      uniffiDestroy: vi.fn(),
    };
    const ffi = { makeWidgetDriver: vi.fn(() => ({ driver, handle })) } as unknown as Ffi;
    // Fake iframe whose contentWindow records what the pump posts back at it.
    const posted: { data: Record<string, unknown>; target: string }[] = [];
    const contentWindow = {
      postMessage: vi.fn((data: Record<string, unknown>, target: string) =>
        posted.push({ data, target }),
      ),
    };
    const iframe = {
      contentWindow,
      addEventListener: () => {},
      removeEventListener: () => {},
    } as unknown as HTMLIFrameElement;
    // Synthetic widget->pump message: source must be OUR iframe's contentWindow
    // and origin must match the resolved URL's origin or strict mode drops it.
    const fire = (data: unknown) =>
      winListeners.message?.forEach((fn) =>
        fn({ source: contentWindow, origin: WIDGET_ORIGIN, data } as unknown as MessageEvent),
      );
    const pump = runWidgetPump({
      ffi,
      room: {},
      widgetId: "w",
      resolvedUrl: `${WIDGET_ORIGIN}/`,
      iframe,
      mode: overrides.mode ?? "strict",
      approved: overrides.approved,
      rtcTransports: overrides.rtcTransports,
      capabilityExtras: overrides.capabilityExtras,
      onCapabilitiesRenegotiated: overrides.onCapabilitiesRenegotiated,
      onCapabilitiesGranted: overrides.onCapabilitiesGranted,
    });
    return { driver, handle, dispose: pump.dispose, pump, fire, posted, ffi };
  }

  const rtcRequest = {
    api: "fromWidget",
    requestId: "r1",
    widgetId: "w",
    action: "org.matrix.msc4515.get_rtc_transports",
    data: {},
  };
  // The shim resolves promises (provider -> reply -> postMessage); flush the
  // microtask queue under fake timers the same way async pump code settles.
  const flush = () => vi.advanceTimersByTimeAsync(0);

  it("strict + approved: answers get_rtc_transports itself with the provider's transports", async () => {
    const transports = [{ type: "livekit", livekit_service_url: "https://sfu.example" }];
    const provider = vi.fn(async () => transports);
    const { handle, fire, posted } = startPump({
      approved: new Set(["m.always_on_screen"]),
      rtcTransports: provider,
    });
    fire(rtcRequest);
    await flush();
    expect(provider).toHaveBeenCalledTimes(1);
    expect(posted).toHaveLength(1);
    expect(posted[0].target).toBe(WIDGET_ORIGIN); // exact origin, never "*" in strict
    expect(posted[0].data).toEqual({ ...rtcRequest, response: { rtc_transports: transports } });
    // Answered by the pump — never forwarded into the machine.
    expect(handle.send).not.toHaveBeenCalled();
  });

  it.each([
    ["undefined approved set", undefined],
    ["empty approved set", new Set<string>()],
  ])("strict pre-consent (%s): replies with an error and never invokes the provider", async (_name, approved) => {
    const provider = vi.fn(async () => [{ type: "livekit" }]);
    const { handle, fire, posted } = startPump({ approved, rtcTransports: provider });
    fire(rtcRequest);
    await flush();
    expect(provider).not.toHaveBeenCalled(); // no RTC config leak before consent
    expect(posted).toHaveLength(1);
    const response = posted[0].data.response as { error?: { message?: string } };
    expect(response.error?.message).toMatch(/consent|authoriz/i);
    expect(handle.send).not.toHaveBeenCalled();
  });

  it("probe mode: answers with transports even without an approved set", async () => {
    const transports = [{ type: "livekit" }];
    const provider = vi.fn(async () => transports);
    const { fire, posted } = startPump({ mode: "probe", rtcTransports: provider });
    fire(rtcRequest);
    await flush();
    expect(provider).toHaveBeenCalledTimes(1);
    expect(posted).toHaveLength(1);
    expect(posted[0].data.response).toEqual({ rtc_transports: transports });
  });

  it("replies with an error (and doesn't crash) when the transports provider rejects", async () => {
    const provider = vi.fn(async (): Promise<unknown[]> => {
      throw new Error("boom");
    });
    const { fire, posted } = startPump({ approved: new Set(["x"]), rtcTransports: provider });
    fire(rtcRequest);
    await flush(); // an unhandled rejection here would fail the test run
    expect(posted).toHaveLength(1);
    const response = posted[0].data.response as { error?: { message?: string } };
    expect(response.error).toBeDefined();
    expect(response.error?.message).toBeTruthy();
  });

  it("without opts.rtcTransports the action is forwarded to the machine like any message", async () => {
    const { handle, fire, posted } = startPump({ approved: new Set(["x"]) });
    fire(rtcRequest);
    await flush();
    expect(handle.send).toHaveBeenCalledWith(JSON.stringify(rtcRequest));
    expect(posted).toHaveLength(0); // no shim reply
  });

  it("appends org.matrix.msc4515 to the machine's supported_api_versions response", async () => {
    const versionsMsg = {
      api: "fromWidget",
      requestId: "v1",
      action: "supported_api_versions",
      response: { supported_versions: ["0.0.1", "0.0.2"] },
    };
    const { fire, posted } = startPump({
      rtcTransports: async () => [],
      recvQueue: [JSON.stringify(versionsMsg)],
    });
    fire({ api: "fromWidget", action: "supported_api_versions" }); // start the driver + recv loop
    await flush();
    expect(posted).toHaveLength(1);
    const versions = (posted[0].data.response as { supported_versions: string[] })
      .supported_versions;
    // MSC2974 rides along: the pump answers that one too, always.
    expect(versions).toEqual(["0.0.1", "0.0.2", "org.matrix.msc2974", "org.matrix.msc4515"]);
  });

  it("does not duplicate the version string when the machine already advertises it", async () => {
    const versionsMsg = {
      action: "supported_api_versions",
      response: { supported_versions: ["0.0.1", "org.matrix.msc4515"] },
    };
    const { fire, posted } = startPump({
      rtcTransports: async () => [],
      recvQueue: [JSON.stringify(versionsMsg)],
    });
    fire({ api: "fromWidget", action: "supported_api_versions" });
    await flush();
    expect(posted).toHaveLength(1);
    const versions = (posted[0].data.response as { supported_versions: string[] })
      .supported_versions;
    expect(versions.filter((v) => v === "org.matrix.msc4515")).toHaveLength(1);
    expect(versions).toEqual(["0.0.1", "org.matrix.msc4515", "org.matrix.msc2974"]);
  });

  it("does not advertise MSC4515 when rtcTransports is not configured", async () => {
    const versionsMsg = {
      action: "supported_api_versions",
      response: { supported_versions: ["0.0.1", "0.0.2"] },
    };
    const { fire, posted } = startPump({ recvQueue: [JSON.stringify(versionsMsg)] });
    fire({ api: "fromWidget", action: "supported_api_versions" });
    await flush();
    expect(posted).toHaveLength(1);
    const versions = (posted[0].data.response as { supported_versions: string[] })
      .supported_versions;
    expect(versions).not.toContain("org.matrix.msc4515");
    // MSC2974 does not depend on a provider — the pump always answers it.
    expect(versions).toEqual(["0.0.1", "0.0.2", "org.matrix.msc2974"]);
  });
});

/**
 * MSC2974 renegotiation shim (see RENEGOTIATE_CAPABILITIES in driver.ts): the
 * vendored 0.18 machine advertises `org.matrix.msc2974` but has no handler for
 * the action, so the pump answers it. The contract:
 * - the request is acked immediately and NEVER forwarded (the machine would
 *   reply "unknown action" and the widget would see two answers to one request);
 * - the raw capability strings reach the UI, which owns the consent decision;
 * - `notifyCapabilities` can push the outcome to a widget that is blocked on it,
 *   and the widget's ack for that is swallowed rather than fed to the machine;
 * - `capabilityExtras` widens what the machine is offered at handshake time,
 *   still bounded by `approved`.
 */
describe("runWidgetPump MSC2974 renegotiation", () => {
  const winListeners: Record<string, Set<EventListener>> = {};
  const WIDGET_ORIGIN = "https://widget.example";
  const RENEGOTIATE = "org.matrix.msc2974.request_capabilities";
  const SEND_BOARD = "org.matrix.msc2762.send.state_event:net.nordeck.whiteboard";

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

  type PumpOpts = Parameters<typeof runWidgetPump>[0];

  function startPump(overrides: {
    approved?: PumpOpts["approved"];
    capabilityExtras?: PumpOpts["capabilityExtras"];
    onCapabilitiesRenegotiated?: PumpOpts["onCapabilitiesRenegotiated"];
    onCapabilitiesGranted?: PumpOpts["onCapabilitiesGranted"];
  } = {}) {
    const driver = {
      run: vi.fn(() => new Promise<void>(() => {})),
      uniffiDestroy: vi.fn(),
    };
    const handle = {
      send: vi.fn(async () => {}),
      recv: vi.fn(() => new Promise<string | undefined>(() => {})),
      uniffiDestroy: vi.fn(),
    };
    const ffi = { makeWidgetDriver: vi.fn(() => ({ driver, handle })) } as unknown as Ffi;
    const posted: { data: Record<string, unknown>; target: string }[] = [];
    const contentWindow = {
      postMessage: vi.fn((data: Record<string, unknown>, target: string) =>
        posted.push({ data, target }),
      ),
    };
    const iframe = {
      contentWindow,
      addEventListener: () => {},
      removeEventListener: () => {},
    } as unknown as HTMLIFrameElement;
    const fire = (data: unknown) =>
      winListeners.message?.forEach((fn) =>
        fn({ source: contentWindow, origin: WIDGET_ORIGIN, data } as unknown as MessageEvent),
      );
    const pump = runWidgetPump({
      ffi,
      room: {},
      widgetId: "w",
      resolvedUrl: `${WIDGET_ORIGIN}/`,
      iframe,
      mode: "strict",
      ...overrides,
    });
    /** The capabilities provider the pump handed the rust driver. */
    const acquire = () => {
      const call = driver.run.mock.calls[0] as unknown as
        | [unknown, { acquireCapabilities: (c: unknown) => unknown }]
        | undefined;
      return call?.[1].acquireCapabilities;
    };
    return { pump, fire, posted, handle, acquire };
  }

  const renegotiateRequest = (capabilities: string[]) => ({
    api: "fromWidget",
    requestId: "r-reneg",
    widgetId: "w",
    action: RENEGOTIATE,
    data: { capabilities },
  });

  it("acks the request without forwarding it to the machine", () => {
    const { fire, posted, handle } = startPump();
    fire(renegotiateRequest([SEND_BOARD]));
    const ack = posted.find((p) => p.data.action === RENEGOTIATE);
    expect(ack).toBeDefined();
    expect(ack!.data.response).toEqual({});
    expect(ack!.data.requestId).toBe("r-reneg");
    expect(ack!.target).toBe(WIDGET_ORIGIN);
    // Never handed to the 0.18 machine — it has no arm for this action.
    expect(handle.send).not.toHaveBeenCalled();
  });

  it("reports the requested capability strings to the host", () => {
    const seen: string[][] = [];
    const { fire } = startPump({ onCapabilitiesRenegotiated: (caps) => seen.push(caps) });
    fire(renegotiateRequest([SEND_BOARD, "io.element.requires_client", 7 as unknown as string]));
    expect(seen).toEqual([[SEND_BOARD, "io.element.requires_client"]]);
  });

  it("pushes notify_capabilities and swallows the widget's ack for it", () => {
    const { pump, fire, posted, handle } = startPump();
    fire({ api: "fromWidget", action: "supported_api_versions" }); // start the driver
    handle.send.mockClear();
    pump.notifyCapabilities([SEND_BOARD], [SEND_BOARD]);
    const notify = posted.find((p) => p.data.action === "notify_capabilities");
    expect(notify).toBeDefined();
    expect(notify!.data.api).toBe("toWidget");
    expect(notify!.data.data).toEqual({ requested: [SEND_BOARD], approved: [SEND_BOARD] });
    // The widget acks it like any toWidget request. The machine never issued
    // the request, so its reply must not be fed back in.
    fire({ api: "toWidget", requestId: notify!.data.requestId, response: {} });
    expect(handle.send).not.toHaveBeenCalled();
  });

  it("offers the machine the runtime extras on top of what the widget asks for", () => {
    const approved = new Set(["send:state:net.nordeck.whiteboard", "send:msg:m.room.message"]);
    const { fire, acquire } = startPump({
      approved,
      capabilityExtras: capsFromStrings([SEND_BOARD]),
    });
    fire({ api: "fromWidget", action: "supported_api_versions" });
    // The widget restates only its INITIAL request after a reload…
    const granted = acquire()!({
      read: [],
      send: [{ tag: "MessageLikeWithType", inner: { eventType: "m.room.message" } }],
    }) as { send: { tag: string; inner: Record<string, unknown> }[] };
    // …yet the machine is offered the mid-session grant too.
    expect(granted.send.map((f) => f.tag)).toEqual(["MessageLikeWithType", "StateWithType"]);
    expect(granted.send[1].inner).toEqual({ eventType: "net.nordeck.whiteboard" });
  });

  it("still withholds an extra the user has not approved", () => {
    const { fire, acquire } = startPump({
      approved: new Set<string>(),
      capabilityExtras: capsFromStrings([SEND_BOARD]),
    });
    fire({ api: "fromWidget", action: "supported_api_versions" });
    const granted = acquire()!({ read: [], send: [] }) as { send: unknown[] };
    expect(granted.send).toEqual([]);
  });

  it("reports what the machine was actually granted", () => {
    const granted: ReadonlySet<string>[] = [];
    const { fire, acquire } = startPump({
      approved: new Set(["send:state:net.nordeck.whiteboard"]),
      capabilityExtras: capsFromStrings([SEND_BOARD]),
      onCapabilitiesGranted: (g) => granted.push(g),
    });
    fire({ api: "fromWidget", action: "supported_api_versions" });
    acquire()!({ read: [], send: [] });
    expect([...granted[0]]).toEqual(["send:state:net.nordeck.whiteboard"]);
  });
});

/**
 * Pump-vouched capabilities (#5): the 0.18 machine drops capability strings it
 * can't parse (MSC4407 sticky events, MSC4515 rtc_transports) from the widget's
 * request, and current NeoBoard stops on "Missing capabilities" without them.
 * The pump lists them for consent and adds them back to notify_capabilities —
 * approved only when the user approved them (or in probe mode).
 */
describe("runWidgetPump pump-vouched capabilities", () => {
  const winListeners: Record<string, Set<EventListener>> = {};
  const WIDGET_ORIGIN = "https://widget.example";
  const STICKY = "org.matrix.msc4407.send.sticky_event";
  const RTC = "org.matrix.msc4515.rtc_transports";
  const NAV = "org.matrix.msc2931.navigate";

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
  });

  function startPump(opts: { mode?: "strict" | "probe"; approved?: Set<string>; recvQueue?: string[] } = {}) {
    let acquire: ((c: unknown) => unknown) | undefined;
    const driver = {
      run: vi.fn((_room: unknown, provider: { acquireCapabilities: (c: unknown) => unknown }) => {
        acquire = provider.acquireCapabilities;
        return new Promise<void>(() => {});
      }),
      uniffiDestroy: vi.fn(),
    };
    const recvQueue = [...(opts.recvQueue ?? [])];
    const handle = {
      send: vi.fn(async () => {}),
      recv: vi.fn(() =>
        recvQueue.length > 0 ? Promise.resolve<string | undefined>(recvQueue.shift()) : new Promise<string | undefined>(() => {}),
      ),
      uniffiDestroy: vi.fn(),
    };
    const ffi = { makeWidgetDriver: vi.fn(() => ({ driver, handle })) } as unknown as Ffi;
    const posted: Record<string, unknown>[] = [];
    const contentWindow = { postMessage: vi.fn((data: Record<string, unknown>) => posted.push(data)) };
    const iframe = { contentWindow, addEventListener: () => {}, removeEventListener: () => {} } as unknown as HTMLIFrameElement;
    const fire = (data: unknown) =>
      winListeners.message?.forEach((fn) => fn({ source: contentWindow, origin: WIDGET_ORIGIN, data } as unknown as MessageEvent));
    const requested: string[][] = [];
    runWidgetPump({
      ffi,
      room: {},
      widgetId: "w",
      resolvedUrl: `${WIDGET_ORIGIN}/`,
      iframe,
      mode: opts.mode ?? "strict",
      approved: opts.approved,
      onCapabilitiesRequested: (req) => requested.push(req.map((r) => r.key)),
    });
    return { fire, posted, requested, acquire: () => acquire };
  }

  // The widget's answer to the machine's `capabilities` request.
  const capsReply = {
    api: "toWidget",
    widgetId: "w",
    requestId: "c1",
    action: "capabilities",
    data: {},
    response: { capabilities: ["org.matrix.msc2762.receive.state_event:m.room.name", STICKY, RTC, "x.unknown.cap"] },
  };
  // The machine's notify_capabilities, without the strings it dropped.
  const notify = JSON.stringify({
    api: "toWidget",
    widgetId: "w",
    requestId: "n1",
    action: "notify_capabilities",
    data: {
      requested: ["org.matrix.msc2762.receive.state_event:m.room.name"],
      approved: ["org.matrix.msc2762.receive.state_event:m.room.name"],
    },
  });
  const flush = () => vi.advanceTimersByTimeAsync(0);

  it("offers the dropped capabilities for consent, and nothing it doesn't vouch for", async () => {
    const { fire, requested, acquire } = startPump();
    fire(capsReply);
    acquire()!({ read: [], send: [] });
    expect(requested.at(-1)).toEqual([`pump:${STICKY}`, `pump:${RTC}`]);
  });

  it("adds approved ones back to notify_capabilities", async () => {
    const { fire, posted } = startPump({ approved: new Set([`pump:${STICKY}`]), recvQueue: [notify] });
    fire(capsReply);
    await flush();
    const data = posted.at(-1)!.data as { requested: string[]; approved: string[] };
    expect(data.requested).toEqual(expect.arrayContaining([STICKY, RTC]));
    expect(data.approved).toContain(STICKY);
    expect(data.approved).not.toContain(RTC); // asked, not approved
    expect(data.requested).not.toContain("x.unknown.cap");
  });

  it("approves nothing extra before consent; probe mode grants all", async () => {
    const strict = startPump({ recvQueue: [notify] });
    strict.fire(capsReply);
    await flush();
    expect((strict.posted.at(-1)!.data as { approved: string[] }).approved).toEqual([
      "org.matrix.msc2762.receive.state_event:m.room.name",
    ]);
    for (const k of Object.keys(winListeners)) delete winListeners[k];
    const probe = startPump({ mode: "probe", recvQueue: [notify] });
    probe.fire(capsReply);
    await flush();
    expect((probe.posted.at(-1)!.data as { approved: string[] }).approved).toEqual(
      expect.arrayContaining([STICKY, RTC]),
    );
  });

  it("answers navigate itself: matrix.to only, and only once approved", async () => {
    const open = vi.fn();
    (globalThis as unknown as { window: { open: unknown } }).window.open = open;
    const nav = (uri: string) => ({ api: "fromWidget", widgetId: "w", requestId: uri, action: NAV, data: { uri } });
    const room = "https://matrix.to/#/!r:example.org";

    const before = startPump();
    before.fire(nav(room));
    expect(before.posted.at(-1)!.response).toHaveProperty("error");
    for (const k of Object.keys(winListeners)) delete winListeners[k];

    const { fire, posted } = startPump({ approved: new Set([`pump:${NAV}`]) });
    fire(nav("javascript:alert(1)"));
    expect(posted.at(-1)!.response).toHaveProperty("error");
    fire(nav(room));
    expect(posted.at(-1)!.response).toEqual({});
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(room, "_blank", "noopener,noreferrer");
  });

  it("says yes to set_always_on_screen once approved", async () => {
    const aos = { api: "fromWidget", widgetId: "w", requestId: "a1", action: "set_always_on_screen", data: { value: true } };
    const before = startPump();
    before.fire(aos);
    expect(before.posted.at(-1)!.response).toHaveProperty("error");
    for (const k of Object.keys(winListeners)) delete winListeners[k];
    const after = startPump({ approved: new Set(["pump:m.always_on_screen"]) });
    after.fire(aos);
    expect(after.posted.at(-1)!.response).toEqual({ success: true });
  });
});

/**
 * State reads return CURRENT state (problem 1 of the multiplayer tests): the
 * vendored machine answers `read_events` with a state_key from `/messages`,
 * newest first, so widgets folding the list in order kept the room's OLDEST
 * power levels and lost members to their old invite events.
 */
describe("runWidgetPump state reads", () => {
  const winListeners: Record<string, Set<EventListener>> = {};
  const WIDGET_ORIGIN = "https://widget.example";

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

  const pl = (id: string, level: number) => ({
    type: "m.room.power_levels",
    state_key: "",
    event_id: id,
    content: { events: { "io.game.progress": level } },
  });
  const member = (id: string, who: string, membership: string) => ({
    type: "m.room.member",
    state_key: who,
    event_id: id,
    content: { membership },
  });
  const readReq = (requestId: string, type: string, stateKey: string | true) => ({
    api: "fromWidget",
    widgetId: "w",
    requestId,
    action: "org.matrix.msc2876.read_events",
    data: { type, state_key: stateKey, limit: 50 },
  });
  const reply = (req: Record<string, unknown>, response: unknown) => JSON.stringify({ ...req, response });

  function startPump(opts: {
    grants: string[];
    readRoomState?: (type: string, key: string | null) => Promise<unknown[]>;
    replies: () => string[];
  }) {
    let queue: string[] = [];
    const driver = {
      run: vi.fn((_room: unknown, caps: { acquireCapabilities(c: unknown): unknown }) => {
        caps.acquireCapabilities(capsFromStrings(opts.grants));
        queue = opts.replies();
        return new Promise<void>(() => {});
      }),
      uniffiDestroy: vi.fn(),
    };
    const handle = {
      send: vi.fn(async () => {}),
      recv: vi.fn(() =>
        queue.length > 0 ? Promise.resolve<string | undefined>(queue.shift()) : new Promise<string | undefined>(() => {}),
      ),
      uniffiDestroy: vi.fn(),
    };
    const ffi = { makeWidgetDriver: vi.fn(() => ({ driver, handle })) } as unknown as Ffi;
    const posted: Record<string, unknown>[] = [];
    const contentWindow = { postMessage: vi.fn((data: Record<string, unknown>) => posted.push(data)) };
    const iframe = { contentWindow, addEventListener: () => {}, removeEventListener: () => {} } as unknown as HTMLIFrameElement;
    const fire = (data: unknown) =>
      winListeners.message?.forEach((fn) => fn({ source: contentWindow, origin: WIDGET_ORIGIN, data } as unknown as MessageEvent));
    // Everything the widget asked for is approved (keys as capabilities.ts builds them).
    const approved = new Set(
      opts.grants.map((g) => {
        const [, arg] = g.split(/:(.*)/s);
        return `read:state:${arg}`;
      }),
    );
    runWidgetPump({
      ffi,
      room: {},
      widgetId: "w",
      resolvedUrl: `${WIDGET_ORIGIN}/`,
      iframe,
      mode: "strict",
      approved,
      readRoomState: opts.readRoomState,
    });
    return { fire, posted, handle };
  }
  const flush = () => vi.advanceTimersByTimeAsync(0);
  const PL_CAP = "org.matrix.msc2762.receive.state_event:m.room.power_levels";
  const events = (m: Record<string, unknown> | undefined) => (m?.response as { events: { event_id: string }[] }).events.map((e) => e.event_id);

  it("swaps the machine's history for the room's current state", async () => {
    const req = readReq("r1", "m.room.power_levels", "");
    const current = pl("$new", 0);
    const readRoomState = vi.fn(async () => [current]);
    const { fire, posted, handle } = startPump({
      grants: [PL_CAP],
      readRoomState,
      replies: () => [reply(req, { events: [pl("$new", 0), pl("$old", 50)] })],
    });
    fire(req);
    await flush();
    expect(handle.send).toHaveBeenCalledWith(JSON.stringify(req)); // the machine still checks capabilities
    expect(readRoomState).toHaveBeenCalledWith("m.room.power_levels", "");
    expect(events(posted[0])).toEqual(["$new"]);
  });

  it("asks for every key on state_key: true, and keeps only what the grants allow", async () => {
    const req = readReq("r2", "m.room.member", true);
    const readRoomState = vi.fn(async () => [member("$a", "@a:x", "join"), member("$b", "@b:x", "join")]);
    const { fire, posted } = startPump({
      grants: ["org.matrix.msc2762.receive.state_event:m.room.member#@a:x"],
      readRoomState,
      replies: () => [reply(req, { events: [member("$a", "@a:x", "join")] })],
    });
    fire(req);
    await flush();
    expect(readRoomState).toHaveBeenCalledWith("m.room.member", null);
    expect(events(posted[0])).toEqual(["$a"]);
  });

  it("without a reader, keeps the machine's newest event per key (join beats the older invite)", async () => {
    const req = readReq("r3", "m.room.member", true);
    const { fire, posted } = startPump({
      grants: ["org.matrix.msc2762.receive.state_event:m.room.member"],
      replies: () => [
        reply(req, {
          events: [member("$join", "@b:x", "join"), member("$a", "@a:x", "join"), member("$invite", "@b:x", "invite")],
        }),
      ],
    });
    fire(req);
    await flush();
    expect(events(posted[0])).toEqual(["$join", "$a"]);
  });

  it("falls back to the newest-per-key list when the reader fails or hangs", async () => {
    const req = readReq("r4", "m.room.power_levels", "");
    const { fire, posted } = startPump({
      grants: [PL_CAP],
      readRoomState: () => new Promise(() => {}),
      replies: () => [reply(req, { events: [pl("$new", 0), pl("$old", 50)] })],
    });
    fire(req);
    await vi.advanceTimersByTimeAsync(STATE_READ_TIMEOUT_MS);
    expect(events(posted[0])).toEqual(["$new"]);
  });

  it("leaves message reads and refused reads alone", async () => {
    const msgReq = { ...readReq("r5", "io.game.move", true), data: { type: "io.game.move", limit: 5 } };
    const refused = readReq("r6", "m.room.power_levels", "");
    const readRoomState = vi.fn(async () => []);
    const msgEvents = [{ type: "io.game.move", event_id: "$m2" }, { type: "io.game.move", event_id: "$m1" }];
    const { fire, posted } = startPump({
      grants: [PL_CAP],
      readRoomState,
      replies: () => [
        reply(msgReq, { events: msgEvents }),
        reply(refused, { error: { message: "Not allowed to read state event" } }),
      ],
    });
    fire(msgReq);
    fire(refused);
    await flush();
    expect(readRoomState).not.toHaveBeenCalled();
    expect(events(posted[0])).toEqual(["$m2", "$m1"]);
    expect(posted[1]?.response).toEqual({ error: { message: "Not allowed to read state event" } });
  });

  it("newestPerStateKey keeps non-state events and the first event of each key", () => {
    expect(newestPerStateKey([pl("$1", 0), { type: "x" }, pl("$2", 1), member("$3", "@a", "join")])).toEqual([
      pl("$1", 0),
      { type: "x" },
      member("$3", "@a", "join"),
    ]);
  });
});
