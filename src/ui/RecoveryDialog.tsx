/**
 * Recovery / verification dialog (ADR 0011).
 *
 * Shown after a *non-QR* login (SSO/password, `src/matrix/oidc.ts`). Such a
 * login does not transfer cross-signing/backup secrets, so this device starts
 * out `unverified` and cannot decrypt existing E2EE rooms. The dialog reports
 * the device's verification/recovery status and lets the user paste their
 * recovery key to import the secrets, after which the device becomes verified
 * and rooms decrypt. QR logins (ADR 0008) do this automatically and must NOT
 * show this dialog. When the account has other cross-signed devices, it also
 * offers the interactive path (`onVerifyDevice` → VerifyDeviceDialog).
 *
 * Presentational + self-contained: it receives the authenticated `client` and
 * lifecycle callbacks via props and never touches app-level state directly. All
 * FFI access is funnelled through `src/matrix/recovery.ts`.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  classifyRecoveryError,
  getEncryption,
  isDeviceUsable,
  onVerificationChange,
  readEncryptionStatus,
  recoverWithKey,
  recoveryKeyFormatHint,
  waitForE2eeInit,
  waitForVerified,
  type EncryptionApi,
  type EncryptionStatus,
} from "../matrix/recovery";

export interface RecoveryDialogProps {
  /** The authenticated FFI client (from a non-QR login). */
  client: unknown;
  /**
   * Called once the device is verified (either it already was, or `recover`
   * succeeded). The host should dismiss the dialog and proceed to the app.
   */
  onVerified: () => void;
  /**
   * Called when the user dismisses the dialog without recovering. E2EE history
   * stays undecryptable; newly received keys still work. Optional — omit to
   * make recovery mandatory (no skip button).
   */
  onSkip?: () => void;
  /**
   * Called when the user picks "verify with another device" instead. Only
   * offered when the account actually has cross-signed devices to verify
   * against. Optional — omit to hide the interactive path.
   */
  onVerifyDevice?: () => void;
}

type Step = "checking" | "needs-recovery" | "recovering" | "finishing" | "verified" | "error";

const STATUS_LABEL: Record<EncryptionStatus["verification"], string> = {
  unknown: "Checking…",
  verified: "This device can decrypt your encrypted rooms.",
  unverified: "This device cannot yet decrypt your encrypted rooms.",
};

/** Bounded wait for the verified flip after a recover() that resolved. */
const VERIFIED_WAIT_MS = 20_000;

export function RecoveryDialog(props: RecoveryDialogProps) {
  const { client, onVerified, onSkip, onVerifyDevice } = props;

  const [step, setStep] = useState<Step>("checking");
  const [status, setStatus] = useState<EncryptionStatus | null>(null);
  const [key, setKey] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [canVerifyDevice, setCanVerifyDevice] = useState(false);

  // The encryption FFI object is stable for the client's lifetime; cache it
  // PER CLIENT (a stale cache from a previous client must never survive).
  const encRef = useRef<{ client: unknown; enc: EncryptionApi } | null>(null);
  const getEnc = useCallback((): EncryptionApi => {
    if (!encRef.current || encRef.current.client !== client) {
      encRef.current = { client, enc: getEncryption(client) };
    }
    return encRef.current.enc;
  }, [client]);

  // Initial status read + subscribe to verification changes so a recover()
  // completing anywhere flips us to "verified" without polling. The state
  // reads are only meaningful once the SDK's E2EE init task (spawned at
  // login/restore, network-bound) has finished — wait for it first, bounded.
  useEffect(() => {
    let cancelled = false;
    let handle: { cancel(): void } | null = null;
    (async () => {
      const enc = getEnc();
      await waitForE2eeInit(enc);
      if (cancelled) return;
      const initial = readEncryptionStatus(enc);
      setStatus(initial);
      // Success is always shown explicitly (the "done" screen) and the host is
      // only notified when the user clicks Continue — an auto-close here made a
      // successful recover look like the dialog silently vanished.
      setStep(isDeviceUsable(initial) ? "verified" : "needs-recovery");

      handle = onVerificationChange(enc, (verification) => {
        setStatus((prev) => (prev ? { ...prev, verification } : prev));
        if (verification === "verified") {
          setStep("verified");
          setKey(""); // drop the secret from state as soon as it's not needed
        }
      });

      // Only offer the interactive path when there is a device to talk to
      // (cross-signed, non-dehydrated — the FFI filters those).
      if (onVerifyDevice) {
        enc
          .hasDevicesToVerifyAgainst()
          .then((has) => !cancelled && setCanVerifyDevice(has))
          .catch(() => {});
      }
    })().catch((e) => {
      if (!cancelled) {
        setErrorMsg(String((e as Error)?.message ?? e));
        setStep("error");
      }
    });
    return () => {
      cancelled = true;
      handle?.cancel();
    };
    // onVerified is intentionally excluded: we only want this to run per client.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getEnc]);

  const submit = useCallback(async () => {
    if (!key.trim()) return;
    setStep("recovering");
    setErrorMsg("");
    const enc = getEnc();
    try {
      await recoverWithKey(enc, key);
    } catch (e) {
      const failure = classifyRecoveryError(e);
      console.warn(`[recovery] recover failed (${failure.kind}): ${failure.detail}`);
      // "Import" means the key WAS right — secret storage opened — but a stored
      // secret was damaged. Cross-signing may still have imported: if the
      // device reads verified, this is a success with a caveat, not a failure
      // (Element X treats it the same; upstream rust-sdk PR #5647).
      if (failure.kind === "import" && isDeviceUsable(readEncryptionStatus(enc))) {
        setStatus(readEncryptionStatus(enc));
        setStep("verified");
        return;
      }
      setErrorMsg(userMessageFor(failure.kind, failure.detail, key));
      setStep("error");
      return;
    }
    // recover() resolved. The verified flip can lag behind (it needs the
    // /keys/query round-trips) — wait bounded instead of silently resetting.
    const after = readEncryptionStatus(enc);
    setStatus(after);
    if (isDeviceUsable(after)) {
      setStep("verified");
      return;
    }
    setStep("finishing");
    const ok = await waitForVerified(enc, VERIFIED_WAIT_MS);
    if (ok) {
      setStatus(readEncryptionStatus(enc));
      setStep("verified");
    } else {
      // Key accepted, secrets imported, but the device never read verified —
      // typically a secret is missing from the account's secret storage
      // (upstream rust-sdk #4859). Be explicit; a silent reset here looked
      // like "nothing happened".
      console.warn("[recovery] recover succeeded but device did not become verified within", VERIFIED_WAIT_MS, "ms — status:", readEncryptionStatus(enc));
      setErrorMsg(
        "Your key was accepted, but this device still couldn't be fully verified — " +
          "some encryption secrets seem to be missing from your account's secure storage. " +
          "Try verifying with another signed-in device instead, or reset your recovery key from a working device.",
      );
      setStep("error");
    }
  }, [key, getEnc, onVerified]);

  const verification = status?.verification ?? "unknown";
  const busy = step === "recovering" || step === "checking" || step === "finishing";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Set up secure messaging"
      data-testid="recovery-dialog"
      style={S.overlay}
    >
      <div className="mc-card" style={S.card}>
        <div className="mc-brand">
          <span className="mc-logo" aria-hidden="true" />
          <h2 className="mc-title">Secure messaging</h2>
        </div>
        <p className="mc-tagline">
          You signed in without an existing device, so this session still needs
          your recovery key to read encrypted messages.
        </p>

        <div
          className="mc-status"
          data-testid="recovery-status"
          data-verification={verification}
        >
          <span
            className={
              "mc-dot " +
              (verification === "verified"
                ? "is-ready"
                : verification === "unverified"
                  ? "is-missing"
                  : "is-loading")
            }
          />
          <span>{STATUS_LABEL[verification]}</span>
        </div>

        {step === "verified" ? (
          <div data-testid="recovery-done">
            <p className="mc-sent">Recovery complete — you can read your rooms.</p>
            <button
              type="button"
              className="mc-btn mc-btn-primary"
              data-testid="recovery-continue"
              onClick={onVerified}
            >
              Continue
            </button>
          </div>
        ) : (
          <>
            <div className="mc-block">
              <label className="mc-block-label" htmlFor="recovery-key-input">
                Enter your recovery key (also called security key or phrase). It
                was shown to you when you first set up encryption.
              </label>
              <textarea
                id="recovery-key-input"
                data-testid="recovery-key-input"
                className="mc-recovery-input"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder="EsT• •••• •••• •••• •••• •••• •••• ••••"
                autoComplete="off"
                spellCheck={false}
                rows={2}
                disabled={busy}
                style={S.keyInput}
              />
            </div>

            {step === "error" && errorMsg && (
              <p className="mc-hint" data-testid="recovery-error" role="alert" style={S.error}>
                {errorMsg}
              </p>
            )}

            <button
              type="button"
              className="mc-btn mc-btn-primary"
              data-testid="recovery-submit"
              onClick={() => void submit()}
              disabled={busy || !key.trim()}
            >
              {step === "recovering"
                ? "Verifying…"
                : step === "finishing"
                  ? "Finishing…"
                  : "Unlock encrypted messages"}
            </button>

            {onVerifyDevice && canVerifyDevice && (
              <button
                type="button"
                className="mc-btn mc-btn-secondary"
                data-testid="recovery-verify-device"
                onClick={onVerifyDevice}
                disabled={busy}
                style={S.skip}
              >
                Verify with another device instead
              </button>
            )}

            {onSkip && (
              <button
                type="button"
                className="mc-btn mc-btn-secondary"
                data-testid="recovery-skip"
                onClick={onSkip}
                disabled={busy}
                style={S.skip}
              >
                Skip for now
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/**
 * Turn a classified `recover*` failure into a message the user can act on —
 * split by cause instead of the old blanket "check your key" (which also
 * covered network errors and damaged server-side secrets).
 */
function userMessageFor(kind: ReturnType<typeof classifyRecoveryError>["kind"], detail: string, key: string): string {
  switch (kind) {
    case "wrong-key": {
      const hint = recoveryKeyFormatHint(key);
      return (
        "That key doesn't unlock this account's secure storage — check it and try again." +
        (hint ? ` Hint: ${hint}.` : "") +
        ` (${detail})`
      );
    }
    case "import":
      return (
        "Your key is correct, but some secrets stored in your account are damaged and could not be imported. " +
        "Verifying with another signed-in device may still work. " +
        `(${detail})`
      );
    case "network":
      return `A network or server error interrupted the recovery — your key was not judged. Please try again. (${detail})`;
    default:
      return `Could not unlock with that key. (${detail})`;
  }
}

const S: Record<string, React.CSSProperties> = {
  overlay: {
    position: "fixed",
    inset: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    background: "rgba(0,0,0,0.55)",
    padding: "1rem",
    zIndex: 20,
  },
  card: {
    maxWidth: 460,
    width: "100%",
    maxHeight: "90vh",
    overflowY: "auto",
  },
  keyInput: {
    width: "100%",
    boxSizing: "border-box",
    resize: "vertical",
    font: "inherit",
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
    fontSize: "0.95rem",
    padding: "0.6rem 0.7rem",
    color: "var(--text)",
    background: "var(--card)",
    border: "2px solid var(--card-border)",
    borderRadius: 10,
    outline: "none",
  },
  error: { color: "var(--err)" },
  skip: { width: "100%", marginTop: "0.6rem" },
};
