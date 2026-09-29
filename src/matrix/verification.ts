/**
 * Interactive device verification (SAS/emoji) over the rust-sdk
 * `SessionVerificationController` FFI — the "verify with another device"
 * path deferred by ADR 0011, now implemented.
 *
 * Framework-free state machine so it is unit-testable with a fake controller.
 * The hardening here mirrors what Element X (Android/iOS) learned the hard way
 * against the same FFI (references are rust-sdk issue/PR numbers):
 *
 *  - The controller + delegate MUST exist before sync delivers an incoming
 *    `m.key.verification.request`, or the request is silently dropped (the
 *    client-level handlers no-op without a controller). So the service is
 *    created once per client, right after login/restore, not per dialog.
 *  - Never call back into the controller (or `setDelegate`) synchronously from
 *    inside a delegate callback — the callbacks fire under the delegate lock
 *    (deadlock, #6669; fixed only after 0.18). Every delegate handler defers
 *    via queueMicrotask.
 *  - `didFinish` is NOT success: the self-signing upload can fail silently and
 *    leave the device unverified (#6242). Success is gated on
 *    `verificationState === verified` within a bounded wait.
 *  - After `cancelVerification()` the SDK "doesn't always call didCancel", so
 *    the cancel is synthesized locally (Element X Android does the same).
 *  - If the OTHER side starts SAS first, the FFI auto-accepts and fires
 *    `didStartSasVerification` — so we only call `startSasVerification()` when
 *    SAS hasn't already started, and tolerate the "another verification flow
 *    ongoing" error that the race can still produce.
 *  - Verification requests expire after 10 minutes (spec) and a SAS flow dies
 *    after 60 s of inactivity — both only surface as `didCancel`. A local
 *    request timer produces a clearer outcome for the first case.
 *  - Emoji AND decimal comparison data must be handled: a decimal-only
 *    negotiation still reports emojis on one side (#6944) — showing the
 *    decimals when that's what was negotiated keeps both sides comparable.
 */

import { getEncryption, type EncryptionApi, waitForBackupEnabled, waitForE2eeInit, waitForVerified } from "./recovery";

// ---------------------------------------------------------------------------
// Structural FFI types (subset) — kept local so tests can fake them.
// ---------------------------------------------------------------------------

/** One emoji of the SAS short-auth string. Copied out of the FFI objects. */
export interface SasEmoji {
  symbol: string;
  description: string;
}

export interface SasComparison {
  emojis?: SasEmoji[];
  decimals?: number[];
}

/** An incoming request from another of the user's devices. */
export interface IncomingVerificationRequest {
  senderId: string;
  flowId: string;
  deviceId: string;
  deviceDisplayName?: string;
}

interface FfiEmoji {
  symbol(): string;
  description(): string;
}

interface FfiVerificationData {
  tag?: string;
  inner?: { emojis?: FfiEmoji[]; values?: number[] };
}

interface FfiRequestDetails {
  senderProfile?: { userId?: string };
  flowId?: string;
  deviceId?: string;
  deviceDisplayName?: string;
}

export interface VerificationDelegate {
  didReceiveVerificationRequest(details: FfiRequestDetails): void;
  didAcceptVerificationRequest(): void;
  didStartSasVerification(): void;
  didReceiveVerificationData(data: FfiVerificationData): void;
  didFail(): void;
  didCancel(): void;
  didFinish(): void;
}

/** Narrow view of the FFI `SessionVerificationController`. */
export interface VerificationControllerApi {
  setDelegate(delegate: VerificationDelegate | undefined): void;
  requestDeviceVerification(asyncOpts_?: { signal: AbortSignal }): Promise<void>;
  acknowledgeVerificationRequest(
    senderId: string,
    flowId: string,
    asyncOpts_?: { signal: AbortSignal },
  ): Promise<void>;
  acceptVerificationRequest(asyncOpts_?: { signal: AbortSignal }): Promise<void>;
  startSasVerification(asyncOpts_?: { signal: AbortSignal }): Promise<void>;
  approveVerification(asyncOpts_?: { signal: AbortSignal }): Promise<void>;
  declineVerification(asyncOpts_?: { signal: AbortSignal }): Promise<void>;
  cancelVerification(asyncOpts_?: { signal: AbortSignal }): Promise<void>;
}

// ---------------------------------------------------------------------------
// Flow state machine
// ---------------------------------------------------------------------------

export type VerificationPhase =
  | "idle"
  /** Outgoing request sent — the user must accept it on the other device. */
  | "requested"
  /** Request accepted on both ends; SAS is being negotiated. */
  | "ready"
  /** SAS running, waiting for the comparison data. */
  | "sas"
  /** Emojis/decimals on screen — waiting for the user's match/no-match. */
  | "comparing"
  /** User confirmed the match; waiting for the other side / the SDK. */
  | "confirming"
  /** SAS done — waiting for the device to actually read `verified` (#6242). */
  | "finishing"
  | "verified"
  | "cancelled"
  | "failed";

const TERMINAL: ReadonlySet<VerificationPhase> = new Set(["verified", "cancelled", "failed"]);

// The FFI returns one shared SessionVerificationController per client, i.e.
// one delegate slot. Track which delegate is installed so a stale service's
// deferred dispose cannot strip a newer service's delegate (StrictMode).
const INSTALLED_DELEGATE = new WeakMap<VerificationControllerApi, VerificationDelegate>();

export interface VerificationEvents {
  /** Every phase change, with an optional human-oriented detail string. */
  onPhase(phase: VerificationPhase, detail?: string): void;
  /** SAS comparison data (fires once, right before phase "comparing"). */
  onSasData(data: SasComparison): void;
}

export interface VerificationServiceOptions {
  /** How long an outgoing request may sit unaccepted. Spec lifetime is 10 min. */
  requestTimeoutMs?: number;
  /** Bounded wait for `verified` after didFinish (#6242). */
  verifiedTimeoutMs?: number;
  /**
   * Bounded wait, after `verified`, for the backup key to arrive from the
   * other device (secret gossip → `BackupState::Enabled`). On timeout the flow
   * still settles as `verified`, with detail {@link KEYS_PENDING}.
   */
  secretsTimeoutMs?: number;
}

const DEFAULTS: Required<VerificationServiceOptions> = {
  requestTimeoutMs: 10 * 60 * 1000,
  verifiedTimeoutMs: 20 * 1000,
  secretsTimeoutMs: 30 * 1000,
};

/**
 * `detail` values of the terminal `verified` phase: whether the key backup got
 * enabled (= the backup decryption key arrived from the other device) before
 * `secretsTimeoutMs` ran out. Issue #15.
 */
export const KEYS_READY = "keys-ready";
export const KEYS_PENDING = "keys-pending";

/**
 * Owns the (single) FFI controller + delegate for a client and at most ONE
 * active verification flow at a time — which matches the FFI, which errors on a
 * second concurrent request. Incoming requests are surfaced through
 * `onIncomingRequest` even when no dialog is open, so the app can prompt.
 */
export class VerificationService {
  private controller: VerificationControllerApi;
  private enc: EncryptionApi;
  private ownUserId: string;
  private opts: Required<VerificationServiceOptions>;
  // Keep a strong reference to the delegate: uniffi's vtable bridges to this
  // exact object and a GC'd callback would break the callback interface.
  private delegate: VerificationDelegate;
  private events: VerificationEvents | null = null;
  private phase: VerificationPhase = "idle";
  private sasStarted = false;
  private requestTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  // resetFlow() cancelling a live flow may still produce a late didCancel from
  // the SDK ("doesn't always" ≠ never) — swallow exactly one so it can't kill
  // the flow that replaced it.
  private swallowNextCancel = false;

  /** App hook: an incoming request arrived (from another of the user's devices). */
  onIncomingRequest: ((req: IncomingVerificationRequest) => void) | null = null;

  constructor(
    controller: VerificationControllerApi,
    enc: EncryptionApi,
    ownUserId: string,
    opts?: VerificationServiceOptions,
  ) {
    this.controller = controller;
    this.enc = enc;
    this.ownUserId = ownUserId;
    this.opts = { ...DEFAULTS, ...opts };
    // Every handler defers: the FFI invokes these under its delegate lock and
    // re-entering the controller from here deadlocks (#6669, fixed post-0.18).
    this.delegate = {
      didReceiveVerificationRequest: (d) => queueMicrotask(() => this.handleIncoming(d)),
      didAcceptVerificationRequest: () => queueMicrotask(() => void this.handleAccepted()),
      didStartSasVerification: () => queueMicrotask(() => this.handleSasStarted()),
      didReceiveVerificationData: (d) => queueMicrotask(() => this.handleData(d)),
      didFail: () =>
        queueMicrotask(() => {
          if (this.phase === "finishing") return; // waitForVerified decides
          this.settle("failed", "The other device reported a failure.");
        }),
      didCancel: () =>
        queueMicrotask(() => {
          if (this.swallowNextCancel) {
            this.swallowNextCancel = false; // stale cancel of a flow we replaced
            return;
          }
          if (this.phase === "finishing") return; // waitForVerified decides
          this.settle("cancelled", "The verification was cancelled (by the other device, or it timed out).");
        }),
      didFinish: () => queueMicrotask(() => void this.handleFinished()),
    };
    controller.setDelegate(this.delegate);
    INSTALLED_DELEGATE.set(controller, this.delegate);
  }

  get currentPhase(): VerificationPhase {
    return this.phase;
  }

  /** Attach/replace the UI listening to the active flow. */
  setEvents(events: VerificationEvents | null): void {
    this.events = events;
  }

  /**
   * Start an OUTGOING self-verification: sends `m.key.verification.request` to
   * all other own devices. Any stale previous flow is cancelled first — the FFI
   * has no reset and refuses a second request while one is pending.
   */
  async start(): Promise<void> {
    if (this.disposed) return;
    await this.resetFlow();
    this.setPhase("requested", "Open one of your other signed-in devices and accept the request.");
    try {
      await this.controller.requestDeviceVerification();
    } catch (e) {
      this.settle("failed", `Could not send the verification request: ${msg(e)}`);
      return;
    }
    this.requestTimer = setTimeout(() => {
      if (this.phase !== "requested") return; // flow advanced — timer is moot
      void this.controller.cancelVerification().catch(() => {});
      this.settle("cancelled", "No other device accepted the request in time.");
    }, this.opts.requestTimeoutMs);
  }

  /** Accept an INCOMING request previously surfaced via `onIncomingRequest`. */
  async acceptIncoming(req: IncomingVerificationRequest): Promise<void> {
    if (this.disposed) return;
    await this.resetFlow();
    this.setPhase("requested", "Accepting the request…");
    try {
      await this.controller.acknowledgeVerificationRequest(req.senderId, req.flowId);
      await this.controller.acceptVerificationRequest();
      // Element X iOS: don't rely on didAcceptVerificationRequest for the
      // responder — the rust state machine can advance before the HTTP send
      // returns. Reaching this point means accepted.
      await this.handleAccepted();
    } catch (e) {
      this.settle("failed", `Could not accept the request: ${msg(e)}`);
    }
  }

  /** The user says the emojis/decimals match. */
  async confirmMatch(): Promise<void> {
    if (this.phase !== "comparing") return;
    this.setPhase("confirming", "Waiting for the other device to confirm…");
    try {
      await this.controller.approveVerification();
    } catch (e) {
      this.settle("failed", `Could not send the confirmation: ${msg(e)}`);
    }
  }

  /** The user says they do NOT match. */
  async confirmMismatch(): Promise<void> {
    if (this.phase !== "comparing") return;
    try {
      await this.controller.declineVerification();
    } catch {
      /* the local settle below is the outcome either way */
    }
    this.settle("failed", "The codes did not match. This can mean an attack — try again from a trusted network.");
  }

  /** User-initiated abort. The cancelled outcome is synthesized locally. */
  async cancel(): Promise<void> {
    if (TERMINAL.has(this.phase) || this.phase === "idle") return;
    try {
      await this.controller.cancelVerification();
    } catch {
      /* ignore — the SDK may already consider the flow dead */
    }
    // The SDK doesn't reliably fire didCancel after an own cancel.
    this.settle("cancelled", "Verification cancelled.");
  }

  /** Detach the delegate. The service must not be used afterwards. */
  dispose(): void {
    this.disposed = true;
    this.clearTimer();
    this.events = null;
    this.onIncomingRequest = null;
    // Deferred for the same re-entrancy reason as the handlers. Only clear if
    // OUR delegate is still the installed one — the FFI hands out one shared
    // controller per client, and a StrictMode create→dispose→create sequence
    // must not let the stale dispose strip the successor's delegate.
    queueMicrotask(() => {
      if (INSTALLED_DELEGATE.get(this.controller) !== this.delegate) return;
      INSTALLED_DELEGATE.delete(this.controller);
      try {
        this.controller.setDelegate(undefined);
      } catch {
        /* controller may already be freed */
      }
    });
  }

  // -- internals ------------------------------------------------------------

  private async resetFlow(): Promise<void> {
    this.clearTimer();
    if (!TERMINAL.has(this.phase) && this.phase !== "idle") {
      this.swallowNextCancel = true;
      await this.controller.cancelVerification().catch(() => {});
    }
    this.phase = "idle";
    this.sasStarted = false;
  }

  private handleIncoming(d: FfiRequestDetails): void {
    if (this.disposed) return;
    const req: IncomingVerificationRequest = {
      senderId: d.senderProfile?.userId ?? "",
      flowId: d.flowId ?? "",
      deviceId: d.deviceId ?? "",
      deviceDisplayName: d.deviceDisplayName,
    };
    if (!req.flowId) return; // malformed — nothing we could acknowledge
    // SECURITY: the FFI forwards verification requests from ANY room member,
    // not just our own devices. The device-verification UI says "another of
    // your devices" — showing a stranger's request there would trick the user
    // into cross-signing an attacker's identity. Own-user requests only;
    // user-verification (other people) is deliberately unsupported for now.
    if (req.senderId !== this.ownUserId) {
      console.warn(`[verify] ignoring verification request from other user ${req.senderId}`);
      return;
    }
    this.onIncomingRequest?.(req);
  }

  private async handleAccepted(): Promise<void> {
    // Forward-only: acceptance is only meaningful while we wait for it. A late
    // didAcceptVerificationRequest (e.g. after acceptIncoming already
    // synthesized acceptance, or after SAS/data arrived) must not regress the
    // phase or start SAS a second time.
    if (this.phase !== "requested" || this.disposed) return;
    this.clearTimer();
    this.setPhase("ready", "Request accepted — starting the emoji comparison…");
    // If the other side already transitioned to SAS, the FFI auto-accepted it
    // and didStartSasVerification fired (or will); starting again would error.
    if (this.sasStarted) return;
    try {
      await this.controller.startSasVerification();
    } catch (e) {
      // Benign race: the other device started SAS in the meantime.
      if (!this.sasStarted && !/ongoing/i.test(msg(e))) {
        this.settle("failed", `Could not start the comparison: ${msg(e)}`);
      }
    }
  }

  private handleSasStarted(): void {
    if (this.disposed) return;
    this.sasStarted = true; // always record — guards the startSas race
    // Forward-only: never regress from comparing/confirming/finishing.
    if (this.phase !== "requested" && this.phase !== "ready") return;
    this.clearTimer();
    this.setPhase("sas", "Waiting for the comparison code…");
  }

  private handleData(d: FfiVerificationData): void {
    if (TERMINAL.has(this.phase) || this.disposed) return;
    // Copy everything out of the FFI objects NOW — they are only guaranteed
    // alive during this dispatch, and the UI renders later.
    const data: SasComparison = {};
    try {
      if (d.tag === "Emojis" && d.inner?.emojis) {
        data.emojis = d.inner.emojis.map((e) => ({
          symbol: e.symbol(),
          description: e.description(),
        }));
      } else if (d.tag === "Decimals" && d.inner?.values) {
        data.decimals = [...d.inner.values];
      }
    } catch (e) {
      this.settle("failed", `Could not read the comparison data: ${msg(e)}`);
      return;
    }
    if (!data.emojis && !data.decimals) {
      this.settle("failed", "The other device sent no usable comparison data.");
      return;
    }
    this.events?.onSasData(data);
    this.setPhase("comparing");
  }

  private async handleFinished(): Promise<void> {
    if (TERMINAL.has(this.phase) || this.disposed) return;
    // didFinish ≠ verified (#6242): gate on the actual state flip, bounded.
    this.setPhase("finishing", "Finalizing — fetching your encryption secrets…");
    const ok = await waitForVerified(this.enc, this.opts.verifiedTimeoutMs);
    if (this.disposed) return;
    if (ok) {
      // Cross-signed. The part that makes rooms readable — the backup key —
      // is gossiped by the other device right after; the SDK enables the key
      // backup when it lands. Wait for that (bounded) so the success screen
      // can say whether encrypted rooms will actually decrypt.
      this.setPhase("finishing", "Verified — waiting for your other device to send the encryption keys…");
      const keys = await waitForBackupEnabled(this.enc, this.opts.secretsTimeoutMs);
      if (this.disposed) return;
      this.settle("verified", keys ? KEYS_READY : KEYS_PENDING);
    } else {
      this.settle(
        "failed",
        "The other device finished, but this device still isn't verified — its signature may not have reached the server. Try once more.",
      );
    }
  }

  private settle(phase: "verified" | "cancelled" | "failed", detail?: string): void {
    if (TERMINAL.has(this.phase) || this.disposed) return;
    this.clearTimer();
    if (phase !== "verified") {
      console.warn(`[verify] ${phase}: ${detail ?? ""}`);
    }
    this.setPhase(phase, detail);
  }

  private setPhase(phase: VerificationPhase, detail?: string): void {
    this.phase = phase;
    this.events?.onPhase(phase, detail);
  }

  private clearTimer(): void {
    if (this.requestTimer) {
      clearTimeout(this.requestTimer);
      this.requestTimer = null;
    }
  }
}

function msg(e: unknown): string {
  return String((e as Error)?.message ?? e);
}

// ---------------------------------------------------------------------------
// Service construction against the real client
// ---------------------------------------------------------------------------

/**
 * Build the verification service for a logged-in client. Call ONCE per client,
 * as early as possible (incoming requests that arrive before the controller
 * exists are dropped by the FFI's client-level handlers).
 *
 * Sequencing (per Element X): wait for the E2EE init task, then make sure the
 * own user identity is in the store — `getSessionVerificationController()`
 * throws "Failed retrieving user identity" on a fresh device that hasn't seen
 * a /keys/query yet; `userIdentity(..., fallbackToServer=true)` fetches and
 * stores it.
 */
export async function createVerificationService(
  client: unknown,
  userId: string,
  opts?: VerificationServiceOptions,
): Promise<VerificationService> {
  const c = client as {
    getSessionVerificationController(asyncOpts_?: {
      signal: AbortSignal;
    }): Promise<VerificationControllerApi>;
  };
  const enc = getEncryption(client);
  await waitForE2eeInit(enc);
  try {
    await enc.userIdentity(userId, true);
  } catch {
    /* best-effort — the controller call below gives the real error */
  }
  const controller = await c.getSessionVerificationController();
  return new VerificationService(controller, enc, userId, opts);
}
