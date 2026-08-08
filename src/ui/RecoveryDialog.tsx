/**
 * Recovery / verification dialog (ADR 0011).
 *
 * Shown after a *non-QR* login (SSO/password, `src/matrix/oidc.ts`). Such a
 * login does not transfer cross-signing/backup secrets, so this device starts
 * out `unverified` and cannot decrypt existing E2EE rooms. The dialog reports
 * the device's verification/recovery status and lets the user paste their
 * recovery key to import the secrets (`Encryption.recover`), after which the
 * device becomes verified and rooms decrypt. QR logins (ADR 0008) do this
 * automatically and must NOT show this dialog.
 *
 * Presentational + self-contained: it receives the authenticated `client` and
 * lifecycle callbacks via props and never touches app-level state directly. All
 * FFI access is funnelled through `src/matrix/recovery.ts`.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  getEncryption,
  isDeviceUsable,
  onVerificationChange,
  readEncryptionStatus,
  recoverWithKey,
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
}

type Step = "checking" | "needs-recovery" | "recovering" | "verified" | "error";

const STATUS_LABEL: Record<EncryptionStatus["verification"], string> = {
  unknown: "Checking…",
  verified: "This device can decrypt your encrypted rooms.",
  unverified: "This device cannot yet decrypt your encrypted rooms.",
};

export function RecoveryDialog(props: RecoveryDialogProps) {
  const { client, onVerified, onSkip } = props;

  const [step, setStep] = useState<Step>("checking");
  const [status, setStatus] = useState<EncryptionStatus | null>(null);
  const [key, setKey] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  // The encryption FFI object is stable for the client's lifetime; grab it once.
  const encRef = useRef<EncryptionApi | null>(null);
  const getEnc = useCallback((): EncryptionApi => {
    if (!encRef.current) encRef.current = getEncryption(client);
    return encRef.current;
  }, [client]);

  // Initial status read + subscribe to verification changes so a recover()
  // completing anywhere flips us to "verified" without polling.
  useEffect(() => {
    let cancelled = false;
    let handle: { cancel(): void } | null = null;
    try {
      const enc = getEnc();
      const initial = readEncryptionStatus(enc);
      if (cancelled) return;
      setStatus(initial);
      setStep(isDeviceUsable(initial) ? "verified" : "needs-recovery");
      if (isDeviceUsable(initial)) onVerified();

      handle = onVerificationChange(enc, (verification) => {
        setStatus((prev) => (prev ? { ...prev, verification } : prev));
        if (verification === "verified") {
          setStep("verified");
          onVerified();
        }
      });
    } catch (e) {
      if (!cancelled) {
        setErrorMsg(String((e as Error)?.message ?? e));
        setStep("error");
      }
    }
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
    try {
      await recoverWithKey(getEnc(), key);
      // The verification listener will flip us to "verified"; but read once more
      // in case the listener hasn't fired synchronously.
      const after = readEncryptionStatus(getEnc());
      setStatus(after);
      if (isDeviceUsable(after)) {
        setStep("verified");
        onVerified();
      } else {
        // recover() resolved but the identity isn't usable yet — keep waiting on
        // the listener, but let the user retry if it never lands.
        setStep("needs-recovery");
      }
    } catch (e) {
      setErrorMsg(recoveryErrorMessage(e));
      setStep("error");
    }
  }, [key, getEnc, onVerified]);

  const verification = status?.verification ?? "unknown";
  const busy = step === "recovering" || step === "checking";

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
              {step === "recovering" ? "Verifying…" : "Unlock encrypted messages"}
            </button>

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
 * Turn an FFI recover() rejection into something a user can act on. The FFI
 * surfaces a wrong/malformed key as an opaque error; we keep the raw text but
 * lead with a hint.
 */
function recoveryErrorMessage(e: unknown): string {
  const raw = String((e as Error)?.message ?? e);
  return `Could not unlock with that key — check it and try again. (${raw})`;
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
