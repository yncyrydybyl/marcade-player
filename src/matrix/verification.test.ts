/**
 * Unit tests for the SAS verification state machine (verification.ts) against
 * a fake FFI controller. Mirrors the hardening the module claims:
 * didFinish-gating on verificationState, cancel synthesis, SAS-start races,
 * decimal fallback, terminal-state guards, request timeout.
 */
import { describe, expect, it } from "vitest";
import {
  KEYS_PENDING,
  KEYS_READY,
  VerificationService,
  type SasComparison,
  type VerificationControllerApi,
  type VerificationDelegate,
  type VerificationPhase,
} from "./verification";
import type { EncryptionApi } from "./recovery";

/** Let deferred (queueMicrotask / resolved-promise) work run. */
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

interface Fake {
  controller: VerificationControllerApi;
  delegate: () => VerificationDelegate;
  calls: string[];
  enc: EncryptionApi;
  /** Flip the fake device's verification state (0 unknown, 1 verified, 2 unverified). */
  setVerification(n: number): void;
  /** Flip the fake key-backup state (4 = Enabled). */
  setBackup(n: number): void;
  phases: { phase: VerificationPhase; detail?: string }[];
  sas: SasComparison[];
  svc: VerificationService;
}

function makeFake(opts?: {
  requestTimeoutMs?: number;
  verifiedTimeoutMs?: number;
  secretsTimeoutMs?: number;
  /** Initial backup state replayed by the fake listener (default 4 = Enabled). */
  backup?: number;
  failOn?: Partial<Record<string, string>>;
}): Fake {
  const calls: string[] = [];
  let delegate: VerificationDelegate | undefined;
  const failOn = opts?.failOn ?? {};
  const call = (name: string) => {
    calls.push(name);
    return failOn[name] ? Promise.reject(new Error(failOn[name])) : Promise.resolve();
  };
  const controller: VerificationControllerApi = {
    setDelegate: (d) => {
      delegate = d ?? undefined;
    },
    requestDeviceVerification: () => call("request"),
    acknowledgeVerificationRequest: (s, f) => call(`ack:${s}:${f}`),
    acceptVerificationRequest: () => call("accept"),
    startSasVerification: () => call("startSas"),
    approveVerification: () => call("approve"),
    declineVerification: () => call("decline"),
    cancelVerification: () => call("cancel"),
  };

  let verification = 2; // unverified
  const listeners: ((n: number) => void)[] = [];
  // Backup state: 4 = Enabled (the backup key already arrived), 0 = Unknown.
  let backup = opts?.backup ?? 4;
  const backupListeners: ((n: number) => void)[] = [];
  const enc = {
    verificationStateListener: (l: { onUpdate(n: number): void }) => {
      listeners.push((n) => l.onUpdate(n));
      l.onUpdate(verification); // FFI replays current value on attach
      return { cancel() {}, isFinished: () => false };
    },
    backupStateListener: (l: { onUpdate(n: number): void }) => {
      backupListeners.push((n) => l.onUpdate(n));
      l.onUpdate(backup);
      return { cancel() {}, isFinished: () => false };
    },
  } as unknown as EncryptionApi;

  const svc = new VerificationService(controller, enc, "@me:hs", {
    requestTimeoutMs: opts?.requestTimeoutMs ?? 60_000,
    verifiedTimeoutMs: opts?.verifiedTimeoutMs ?? 200,
    secretsTimeoutMs: opts?.secretsTimeoutMs ?? 200,
  });
  const phases: { phase: VerificationPhase; detail?: string }[] = [];
  const sas: SasComparison[] = [];
  svc.setEvents({
    onPhase: (phase, detail) => phases.push({ phase, detail }),
    onSasData: (d) => sas.push(d),
  });

  return {
    controller,
    delegate: () => {
      if (!delegate) throw new Error("no delegate registered");
      return delegate;
    },
    calls,
    enc,
    setVerification: (n) => {
      verification = n;
      listeners.forEach((l) => l(n));
    },
    setBackup: (n) => {
      backup = n;
      backupListeners.forEach((l) => l(n));
    },
    phases,
    sas,
    svc,
  };
}

const emojiData = () => ({
  tag: "Emojis",
  inner: {
    emojis: [
      { symbol: () => "🐢", description: () => "Turtle" },
      { symbol: () => "🎹", description: () => "Piano" },
    ],
  },
});

describe("VerificationService — outgoing happy path", () => {
  it("walks requested → ready → sas → comparing → confirming → finishing → verified", async () => {
    const f = makeFake();
    await f.svc.start();
    expect(f.calls).toContain("request");
    expect(f.svc.currentPhase).toBe("requested");

    f.delegate().didAcceptVerificationRequest();
    await tick();
    expect(f.calls).toContain("startSas"); // we initiate SAS after acceptance
    f.delegate().didStartSasVerification();
    await tick();
    expect(f.svc.currentPhase).toBe("sas");

    f.delegate().didReceiveVerificationData(emojiData());
    await tick();
    expect(f.svc.currentPhase).toBe("comparing");
    // Data is copied out of the FFI objects (methods → plain fields).
    expect(f.sas[0].emojis).toEqual([
      { symbol: "🐢", description: "Turtle" },
      { symbol: "🎹", description: "Piano" },
    ]);

    await f.svc.confirmMatch();
    expect(f.calls).toContain("approve");
    expect(f.svc.currentPhase).toBe("confirming");

    f.delegate().didFinish();
    await tick();
    expect(f.svc.currentPhase).toBe("finishing");
    f.setVerification(1);
    await tick();
    expect(f.svc.currentPhase).toBe("verified");
  });

  it("supports decimal comparison data (decimal-only negotiation)", async () => {
    const f = makeFake();
    await f.svc.start();
    f.delegate().didAcceptVerificationRequest();
    f.delegate().didStartSasVerification();
    f.delegate().didReceiveVerificationData({ tag: "Decimals", inner: { values: [1234, 5678, 9012] } });
    await tick();
    expect(f.svc.currentPhase).toBe("comparing");
    expect(f.sas[0].decimals).toEqual([1234, 5678, 9012]);
  });
});

describe("VerificationService — didFinish is not success", () => {
  it("fails when the device never reads verified within the bound (#6242)", async () => {
    const f = makeFake({ verifiedTimeoutMs: 30 });
    await f.svc.start();
    f.delegate().didAcceptVerificationRequest();
    f.delegate().didStartSasVerification();
    f.delegate().didFinish();
    await tick();
    expect(f.svc.currentPhase).toBe("finishing");
    await new Promise((r) => setTimeout(r, 60));
    expect(f.svc.currentPhase).toBe("failed");
  });
});

describe("VerificationService — cancellation", () => {
  it("synthesizes cancelled after an own cancel, even when the FFI call throws", async () => {
    const f = makeFake({ failOn: { cancel: "already dead" } });
    await f.svc.start();
    await f.svc.cancel();
    expect(f.svc.currentPhase).toBe("cancelled");
  });

  it("times out an unanswered request via the local timer", async () => {
    const f = makeFake({ requestTimeoutMs: 30 });
    await f.svc.start();
    await new Promise((r) => setTimeout(r, 60));
    expect(f.svc.currentPhase).toBe("cancelled");
    expect(f.calls).toContain("cancel");
  });

  it("ignores further events once terminal", async () => {
    const f = makeFake();
    await f.svc.start();
    f.delegate().didCancel();
    await tick();
    expect(f.svc.currentPhase).toBe("cancelled");
    f.delegate().didFail();
    f.delegate().didFinish();
    await tick();
    expect(f.svc.currentPhase).toBe("cancelled");
  });
});

describe("VerificationService — SAS start races", () => {
  it("does not start SAS again when the other side already started it", async () => {
    const f = makeFake();
    await f.svc.start();
    // Other side transitions first: FFI auto-accepts and fires didStartSas.
    f.delegate().didStartSasVerification();
    await tick();
    f.delegate().didAcceptVerificationRequest();
    await tick();
    expect(f.calls.filter((c) => c === "startSas")).toHaveLength(0);
    // Forward-only: the late acceptance must not regress sas → ready.
    expect(f.svc.currentPhase).toBe("sas");
  });

  it("treats the 'another flow ongoing' race error as benign", async () => {
    const f = makeFake({ failOn: { startSas: "There is another verification flow ongoing." } });
    await f.svc.start();
    f.delegate().didAcceptVerificationRequest();
    await tick();
    expect(f.svc.currentPhase).not.toBe("failed");
  });
});

describe("VerificationService — incoming requests", () => {
  it("surfaces incoming requests and accepts them only on explicit call", async () => {
    const f = makeFake();
    const incoming: unknown[] = [];
    f.svc.onIncomingRequest = (r) => incoming.push(r);
    f.delegate().didReceiveVerificationRequest({
      senderProfile: { userId: "@me:hs" },
      flowId: "flow1",
      deviceId: "DEV",
    });
    await tick();
    expect(incoming).toEqual([
      { senderId: "@me:hs", flowId: "flow1", deviceId: "DEV", deviceDisplayName: undefined },
    ]);
    expect(f.calls).toHaveLength(0); // nothing auto-accepted

    await f.svc.acceptIncoming(incoming[0] as never);
    expect(f.calls).toContain("ack:@me:hs:flow1");
    expect(f.calls).toContain("accept");
    // acceptIncoming synthesizes acceptance (Element X iOS race workaround).
    expect(f.svc.currentPhase).toBe("ready");
  });

  it("drops malformed incoming requests without a flow id", async () => {
    const f = makeFake();
    const incoming: unknown[] = [];
    f.svc.onIncomingRequest = (r) => incoming.push(r);
    f.delegate().didReceiveVerificationRequest({});
    await tick();
    expect(incoming).toHaveLength(0);
  });
});

describe("VerificationService — restart & mismatch", () => {
  it("cancels a stale non-terminal flow before a new start", async () => {
    const f = makeFake();
    await f.svc.start();
    expect(f.svc.currentPhase).toBe("requested");
    await f.svc.start(); // restart while pending
    expect(f.calls.filter((c) => c === "cancel")).toHaveLength(1);
    expect(f.svc.currentPhase).toBe("requested");
  });

  it("declines and fails on mismatch", async () => {
    const f = makeFake();
    await f.svc.start();
    f.delegate().didAcceptVerificationRequest();
    f.delegate().didStartSasVerification();
    f.delegate().didReceiveVerificationData(emojiData());
    await tick();
    await f.svc.confirmMismatch();
    expect(f.calls).toContain("decline");
    expect(f.svc.currentPhase).toBe("failed");
  });
});

describe("VerificationService — review hardening", () => {
  it("drops incoming requests from OTHER users (never shown as own device)", async () => {
    const f = makeFake();
    const incoming: unknown[] = [];
    f.svc.onIncomingRequest = (r) => incoming.push(r);
    f.delegate().didReceiveVerificationRequest({
      senderProfile: { userId: "@attacker:evil" },
      flowId: "flowX",
      deviceId: "EVIL",
      deviceDisplayName: "Chrome on Desktop",
    });
    await tick();
    expect(incoming).toHaveLength(0);
  });

  it("does not regress comparing → ready/sas when late accept/sas events arrive", async () => {
    const f = makeFake();
    await f.svc.start();
    // Data arrives first (out-of-order delivery).
    f.delegate().didStartSasVerification();
    f.delegate().didReceiveVerificationData(emojiData());
    await tick();
    expect(f.svc.currentPhase).toBe("comparing");
    f.delegate().didAcceptVerificationRequest();
    f.delegate().didStartSasVerification();
    await tick();
    expect(f.svc.currentPhase).toBe("comparing");
    expect(f.calls.filter((c) => c === "startSas")).toHaveLength(0);
  });

  it("swallows the stale didCancel produced by resetFlow's own cancel", async () => {
    const f = makeFake();
    await f.svc.start(); // flow 1 pending
    await f.svc.start(); // restart cancels flow 1 (swallowNextCancel armed)
    f.delegate().didCancel(); // stale cancel of flow 1
    await tick();
    expect(f.svc.currentPhase).toBe("requested"); // flow 2 unharmed
    f.delegate().didCancel(); // a real cancel still lands
    await tick();
    expect(f.svc.currentPhase).toBe("cancelled");
  });

  it("ignores didCancel/didFail during finishing — waitForVerified decides", async () => {
    const f = makeFake({ verifiedTimeoutMs: 100 });
    await f.svc.start();
    f.delegate().didAcceptVerificationRequest();
    f.delegate().didStartSasVerification();
    f.delegate().didFinish();
    await tick();
    expect(f.svc.currentPhase).toBe("finishing");
    f.delegate().didCancel();
    f.delegate().didFail();
    await tick();
    expect(f.svc.currentPhase).toBe("finishing");
    f.setVerification(1);
    await tick();
    expect(f.svc.currentPhase).toBe("verified");
  });

  it("request timer is a no-op once the flow advanced past requested", async () => {
    const f = makeFake({ requestTimeoutMs: 40 });
    await f.svc.start();
    f.delegate().didAcceptVerificationRequest();
    await tick(); // ready (timer cleared) — but even a firing timer must no-op
    await new Promise((r) => setTimeout(r, 80));
    expect(f.svc.currentPhase).not.toBe("cancelled");
  });

  it("a second real didAcceptVerificationRequest after acceptIncoming is ignored", async () => {
    const f = makeFake();
    f.delegate().didReceiveVerificationRequest({
      senderProfile: { userId: "@me:hs" },
      flowId: "flow2",
      deviceId: "DEV2",
    });
    await tick();
    await f.svc.acceptIncoming({ senderId: "@me:hs", flowId: "flow2", deviceId: "DEV2" });
    expect(f.svc.currentPhase).toBe("ready");
    const sasCalls = f.calls.filter((c) => c === "startSas").length;
    f.delegate().didAcceptVerificationRequest(); // the SDK's own late event
    await tick();
    expect(f.calls.filter((c) => c === "startSas")).toHaveLength(sasCalls); // no double start
  });

  it("dispose is idempotent, detaches the delegate and silences late events", async () => {
    const f = makeFake();
    await f.svc.start();
    const delegateBefore = f.delegate();
    f.svc.dispose();
    f.svc.dispose();
    await tick();
    // The controller's delegate slot was cleared (deferred, ours installed).
    expect(() => f.delegate()).toThrow(/no delegate/);
    // A late event through the old reference must not resurface.
    delegateBefore.didFail();
    await tick();
    expect(f.phases.filter((p) => p.phase === "failed")).toHaveLength(0);
  });
});


describe("VerificationService — backup key after verification (#15)", () => {
  async function verifyHappyPath(f: Fake) {
    await f.svc.start();
    f.delegate().didAcceptVerificationRequest();
    await tick();
    f.delegate().didStartSasVerification();
    await tick();
    f.delegate().didReceiveVerificationData(emojiData());
    await tick();
    await f.svc.confirmMatch();
    f.delegate().didFinish();
    await tick();
    f.setVerification(1);
    await tick();
  }

  it("settles verified/keys-ready when the backup is already enabled", async () => {
    const f = makeFake({ backup: 4 });
    await verifyHappyPath(f);
    expect(f.svc.currentPhase).toBe("verified");
    expect(f.phases.at(-1)).toEqual({ phase: "verified", detail: KEYS_READY });
  });

  it("waits in finishing for the backup key, then keys-ready when it lands", async () => {
    const f = makeFake({ backup: 0, secretsTimeoutMs: 500 });
    await verifyHappyPath(f);
    expect(f.svc.currentPhase).toBe("finishing");
    expect(f.phases.at(-1)?.detail).toMatch(/encryption keys/);
    f.setBackup(4);
    await tick();
    expect(f.phases.at(-1)).toEqual({ phase: "verified", detail: KEYS_READY });
  });

  it("still settles verified, with keys-pending, when the key never arrives", async () => {
    const f = makeFake({ backup: 0, secretsTimeoutMs: 30 });
    await verifyHappyPath(f);
    await new Promise((r) => setTimeout(r, 60));
    expect(f.phases.at(-1)).toEqual({ phase: "verified", detail: KEYS_PENDING });
  });
});
