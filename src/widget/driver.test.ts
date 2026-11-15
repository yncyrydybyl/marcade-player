import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FALLBACK_AFTER_LOAD_MS, FALLBACK_CAP_MS, runWidgetPump } from "./driver";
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
    const dispose = runWidgetPump({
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
    const dispose = runWidgetPump({
      ffi,
      room: {},
      widgetId: "w",
      resolvedUrl: `${WIDGET_ORIGIN}/`,
      iframe,
      mode: overrides.mode ?? "strict",
      approved: overrides.approved,
      rtcTransports: overrides.rtcTransports,
    });
    return { driver, handle, dispose, fire, posted };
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
    expect(versions).toEqual(["0.0.1", "0.0.2", "org.matrix.msc4515"]);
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
    expect(versions).toEqual(["0.0.1", "org.matrix.msc4515"]);
  });

  it("leaves supported_api_versions untouched when rtcTransports is not configured", async () => {
    const versionsMsg = {
      action: "supported_api_versions",
      response: { supported_versions: ["0.0.1", "0.0.2"] },
    };
    const { fire, posted } = startPump({ recvQueue: [JSON.stringify(versionsMsg)] });
    fire({ api: "fromWidget", action: "supported_api_versions" });
    await flush();
    expect(posted).toHaveLength(1);
    expect(posted[0].data).toEqual(versionsMsg); // passes through unmodified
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
