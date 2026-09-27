/**
 * Unit tests for persistent login: the ClientSessionDelegate (persists MAS's
 * rotated refresh tokens after every SDK refresh) and the ClientDelegate
 * wiring (surfaces a dead session as a re-login prompt).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { attachAuthErrorDelegate, makeSessionDelegate, startQrLogin } from "./login";

const SESSION_KEY = "marcade.session.v1";

/** Minimal in-memory localStorage for the node test environment. */
function installLocalStorage(): Map<string, string> {
  const store = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
  };
  return store;
}

const NATIVE = { tag: "Native" } as const;

function makeDelegate() {
  return makeSessionDelegate({
    makeError: (msg) => new Error(msg),
    slidingSyncVersionNative: NATIVE,
  });
}

/** A full FFI-shaped Session as `saveSessionInKeychain` receives it. */
function ffiSession(over: Record<string, unknown> = {}) {
  return {
    accessToken: "at-1",
    refreshToken: "rt-1",
    userId: "@u:hs",
    deviceId: "DEV",
    homeserverUrl: "https://hs",
    oauthData: "blob",
    slidingSyncVersion: NATIVE,
    ...over,
  };
}

describe("makeSessionDelegate.saveSessionInKeychain", () => {
  let store: Map<string, string>;
  beforeEach(() => {
    store = installLocalStorage();
  });
  afterEach(() => {
    delete (globalThis as any).localStorage;
  });

  it("persists the rotated token pair under the session key", () => {
    const d = makeDelegate();
    d.saveSessionInKeychain(ffiSession({ accessToken: "at-2", refreshToken: "rt-2" }));
    const p = JSON.parse(store.get(SESSION_KEY)!);
    expect(p).toEqual({
      accessToken: "at-2",
      refreshToken: "rt-2",
      userId: "@u:hs",
      deviceId: "DEV",
      homeserverUrl: "https://hs",
      oauthData: "blob",
    });
    // The FFI-only field must not leak into the persisted shape.
    expect("slidingSyncVersion" in p).toBe(false);
  });

  it("overwrites the previous snapshot on every rotation", () => {
    const d = makeDelegate();
    d.saveSessionInKeychain(ffiSession({ refreshToken: "rt-1" }));
    d.saveSessionInKeychain(ffiSession({ refreshToken: "rt-2" }));
    expect(JSON.parse(store.get(SESSION_KEY)!).refreshToken).toBe("rt-2");
  });

  it("never throws across the callback bridge on storage failure", () => {
    (globalThis as any).localStorage = {
      setItem: () => {
        throw new Error("quota");
      },
    };
    const d = makeDelegate();
    expect(() => d.saveSessionInKeychain(ffiSession())).not.toThrow();
  });
});

describe("makeSessionDelegate.retrieveSessionFromKeychain", () => {
  let store: Map<string, string>;
  beforeEach(() => {
    store = installLocalStorage();
  });
  afterEach(() => {
    delete (globalThis as any).localStorage;
  });

  it("returns a full Session (incl. slidingSyncVersion) for the stored user", () => {
    const d = makeDelegate();
    d.saveSessionInKeychain(ffiSession());
    const s = d.retrieveSessionFromKeychain("@u:hs");
    expect(s).toEqual(ffiSession());
  });

  it("falls back to the legacy oidcData field", () => {
    store.set(
      SESSION_KEY,
      JSON.stringify({
        accessToken: "at",
        userId: "@u:hs",
        deviceId: "DEV",
        homeserverUrl: "https://hs",
        oidcData: "legacy-blob",
      }),
    );
    const d = makeDelegate();
    expect(d.retrieveSessionFromKeychain("@u:hs").oauthData).toBe("legacy-blob");
  });

  it("returns oauthData undefined when neither oauthData nor legacy oidcData exist", () => {
    // Valid: the FFI Session's oauthData is optional (e.g. #restore fixtures).
    store.set(
      SESSION_KEY,
      JSON.stringify({
        accessToken: "at",
        userId: "@u:hs",
        deviceId: "DEV",
        homeserverUrl: "https://hs",
      }),
    );
    const d = makeDelegate();
    const s = d.retrieveSessionFromKeychain("@u:hs");
    expect(s.oauthData).toBeUndefined();
    expect(s.slidingSyncVersion).toBe(NATIVE);
  });

  it("throws the injected error type when nothing is stored", () => {
    const d = makeDelegate();
    expect(() => d.retrieveSessionFromKeychain("@u:hs")).toThrowError(
      /no persisted session for @u:hs/,
    );
  });

  it("throws when the stored session belongs to a different user", () => {
    const d = makeDelegate();
    d.saveSessionInKeychain(ffiSession({ userId: "@other:hs" }));
    expect(() => d.retrieveSessionFromKeychain("@u:hs")).toThrow();
  });
});

describe("attachAuthErrorDelegate", () => {
  /** Fake FFI client capturing the delegate; setDelegate is one-shot. */
  function fakeClient() {
    const c: any = {
      delegate: null as any,
      calls: 0,
      setDelegate(d: any) {
        this.calls++;
        if (this.delegate) throw new Error("Delegate already initialized");
        this.delegate = d;
        return { taskHandle: true };
      },
    };
    return c;
  }

  it("registers a delegate that forwards didReceiveAuthError", () => {
    const c = fakeClient();
    const seen: boolean[] = [];
    attachAuthErrorDelegate(c, (soft) => seen.push(soft));
    c.delegate.didReceiveAuthError(true);
    c.delegate.didReceiveAuthError(false);
    expect(seen).toEqual([true, false]);
  });

  it("is idempotent per client (setDelegate is one-shot in the FFI)", () => {
    const c = fakeClient();
    attachAuthErrorDelegate(c, () => {});
    attachAuthErrorDelegate(c, () => {});
    expect(c.calls).toBe(1);
  });

  it("swallows a throwing handler (never throws across the bridge)", () => {
    const c = fakeClient();
    attachAuthErrorDelegate(c, () => {
      throw new Error("boom");
    });
    expect(() => c.delegate.didReceiveAuthError(false)).not.toThrow();
  });

  it("tolerates a client whose setDelegate throws", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const c = {
      setDelegate() {
        throw new Error("no delegate support");
      },
    };
    expect(() => attachAuthErrorDelegate(c, () => {})).not.toThrow();
    warn.mockRestore();
  });

  it("provides an inert onBackgroundTaskErrorReport (interface completeness)", () => {
    const c = fakeClient();
    attachAuthErrorDelegate(c, () => {});
    expect(() => c.delegate.onBackgroundTaskErrorReport("task", {})).not.toThrow();
  });
});

describe("startQrLogin", () => {
  function fakeClient(generateImpl: (listener: any, opts: any) => Promise<void>) {
    const calls: any[] = [];
    return {
      calls,
      client: {
        newLoginWithQrCodeHandler: (cfg: any) => {
          calls.push(cfg);
          return { generate: generateImpl };
        },
      },
    };
  }
  const oidc = { clientName: "t", redirectUri: "http://x/callback", clientUri: "https://x" };

  it("forwards the abort signal to the FFI and maps progress tags to phases", async () => {
    let seenOpts: any;
    const { client } = fakeClient(async (listener, opts) => {
      seenOpts = opts;
      listener.onUpdate({ tag: "QrReady", inner: { qrCode: { toBytes: () => new Uint8Array([1, 2]) } } });
      listener.onUpdate({ tag: "QrScanned", inner: { checkCodeSender: { send: async () => {} } } });
      listener.onUpdate({ tag: "WaitingForToken", inner: { userCode: "ABCDEF" } });
      listener.onUpdate({ tag: "Done" });
    });
    const phases: string[] = [];
    let qr: Uint8Array | null = null;
    let userCode = "";
    let submit: ((c: number) => Promise<void>) | null = null;
    const ac = new AbortController();
    await startQrLogin(
      client,
      oidc,
      {
        onPhase: (p) => phases.push(p),
        onQrReady: (b) => (qr = b),
        onUserCode: (u) => (userCode = u),
        onCheckCodeRequired: (s) => (submit = s),
      },
      { signal: ac.signal },
    );
    expect(seenOpts).toEqual({ signal: ac.signal });
    expect(phases).toEqual(["qr-ready", "qr-scanned", "waiting-for-token", "done"]);
    expect(Array.from(qr!)).toEqual([1, 2]);
    expect(userCode).toBe("ABCDEF");
    expect(submit).toBeTypeOf("function");
  });

  it("passes no options when no signal is given, and surfaces generate() rejections", async () => {
    let seenOpts: unknown = "unset";
    const { client } = fakeClient(async (_l, opts) => {
      seenOpts = opts;
      throw new Error("aborted");
    });
    await expect(startQrLogin(client, oidc, { onPhase: () => {}, onQrReady: () => {} })).rejects.toThrow("aborted");
    expect(seenOpts).toBeUndefined();
  });
});
