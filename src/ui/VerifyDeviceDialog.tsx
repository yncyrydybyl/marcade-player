/**
 * "Verify with another device" dialog — interactive SAS/emoji verification
 * (ADR 0011's deferred path). All FFI interaction lives in
 * `src/matrix/verification.ts`; this component only renders the flow's phases
 * and forwards the user's three decisions (match / no match / cancel).
 *
 * Mounted in two situations:
 *  - outgoing: the user asked to verify THIS device (no `incoming` prop);
 *  - incoming: another of the user's devices requested verification and the
 *    app surfaced it (`incoming` set) — accepting joins that flow.
 */
import { useEffect, useRef, useState } from "react";
import {
  KEYS_PENDING,
  type IncomingVerificationRequest,
  type SasComparison,
  type VerificationPhase,
  type VerificationService,
} from "../matrix/verification";

export interface VerifyDeviceDialogProps {
  service: VerificationService;
  /** Present ⇒ this dialog answers an incoming request instead of starting one. */
  incoming?: IncomingVerificationRequest;
  /** The device is verified — host should refresh its encryption gating. */
  onDone: () => void;
  /** Dismiss (also used after failure/cancel). An active flow is cancelled. */
  onClose: () => void;
  /**
   * Verified, but the backup key never arrived (`KEYS_PENDING`): offer the
   * recovery key as the deterministic way to get it. Optional.
   */
  onUseRecoveryKey?: () => void;
}

export function VerifyDeviceDialog(props: VerifyDeviceDialogProps) {
  const { service, incoming, onDone, onClose, onUseRecoveryKey } = props;
  const [phase, setPhase] = useState<VerificationPhase>("idle");
  const [detail, setDetail] = useState("");
  const [sas, setSas] = useState<SasComparison | null>(null);
  // Incoming requests need the user's explicit consent before we accept them —
  // auto-accepting a verification request would let any of the user's (possibly
  // compromised) sessions push the flow without a human in the loop.
  const [accepted, setAccepted] = useState(!incoming);
  // The flow outlives re-renders; run exactly one start per mount.
  const startedRef = useRef(false);

  useEffect(() => {
    service.setEvents({
      onPhase: (p, d) => {
        setPhase(p);
        setDetail(d ?? "");
      },
      onSasData: setSas,
    });
    if (!startedRef.current && !incoming) {
      startedRef.current = true;
      void service.start();
    }
    return () => service.setEvents(null);
    // service/incoming are stable for the dialog's lifetime by construction.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const acceptRequest = () => {
    if (startedRef.current || !incoming) return;
    startedRef.current = true;
    setAccepted(true);
    void service.acceptIncoming(incoming);
  };

  const close = () => {
    void service.cancel();
    onClose();
  };

  const busy = phase === "confirming" || phase === "finishing";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Verify this device"
      data-testid="verify-dialog"
      style={S.overlay}
    >
      <div className="mc-card" style={S.card}>
        <div className="mc-brand">
          <span className="mc-logo" aria-hidden="true" />
          <h2 className="mc-title">Verify this device</h2>
        </div>

        {!accepted && incoming ? (
          <div data-testid="verify-incoming">
            <p className="mc-tagline">
              A verification request arrived from{" "}
              <strong>
                <code>{incoming.senderId}</code>
              </strong>{" "}
              (device <code>{incoming.deviceId || "?"}</code>
              {incoming.deviceDisplayName
                ? `, “${incoming.deviceDisplayName.slice(0, 40)}”`
                : ""}
              ). That should be YOUR OWN account — only accept if you started
              this on that device just now.
            </p>
            <div style={S.row}>
              <button
                type="button"
                className="mc-btn mc-btn-primary"
                data-testid="verify-accept"
                onClick={acceptRequest}
              >
                Accept
              </button>
              <button
                type="button"
                className="mc-btn mc-btn-secondary"
                data-testid="verify-ignore"
                onClick={onClose}
              >
                Ignore
              </button>
            </div>
          </div>
        ) : phase === "verified" ? (
          <div data-testid="verify-done" data-keys={detail === KEYS_PENDING ? "pending" : "ready"}>
            {detail === KEYS_PENDING ? (
              <>
                <p className="mc-hint" role="status">
                  ✅ Device verified — but the encryption keys haven’t arrived from your other
                  device yet. Keep Element X open in the foreground for a moment; if your
                  encrypted rooms still don’t unlock, enter your recovery key instead.
                </p>
                <div className="mc-row">
                  {onUseRecoveryKey && (
                    <button
                      type="button"
                      className="mc-btn mc-btn-primary"
                      data-testid="verify-use-recovery"
                      onClick={onUseRecoveryKey}
                    >
                      Enter recovery key
                    </button>
                  )}
                  <button
                    type="button"
                    className="mc-btn mc-btn-secondary"
                    data-testid="verify-continue"
                    onClick={onDone}
                  >
                    Continue anyway
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="mc-sent">
                  ✅ Device verified and encryption keys received — your encrypted rooms will
                  unlock as you open them.
                </p>
                <button
                  type="button"
                  className="mc-btn mc-btn-primary"
                  data-testid="verify-continue"
                  onClick={onDone}
                >
                  Continue
                </button>
              </>
            )}
          </div>
        ) : phase === "failed" || phase === "cancelled" ? (
          <div data-testid="verify-failed">
            <p className="mc-hint" role="alert" style={S.error}>
              {phase === "failed" ? "Verification failed." : "Verification cancelled."}{" "}
              {detail}
            </p>
            <button type="button" className="mc-btn mc-btn-primary" onClick={onClose}>
              Close
            </button>
          </div>
        ) : phase === "comparing" && sas ? (
          <div data-testid="verify-compare">
            <p className="mc-tagline">
              Compare with your other device — confirm only if BOTH show exactly
              the same {sas.emojis ? "emojis, in the same order" : "numbers"}.
            </p>
            {sas.emojis ? (
              <div style={S.emojiGrid} data-testid="verify-emojis">
                {sas.emojis.map((e, i) => (
                  <div key={i} style={S.emojiCell}>
                    <span style={S.emojiSymbol} aria-hidden="true">
                      {e.symbol}
                    </span>
                    <span className="mc-muted" style={S.emojiLabel}>
                      {e.description}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p style={S.decimals} data-testid="verify-decimals">
                {sas.decimals?.join(" – ")}
              </p>
            )}
            <div style={S.row}>
              <button
                type="button"
                className="mc-btn mc-btn-primary"
                data-testid="verify-match"
                onClick={() => void service.confirmMatch()}
              >
                They match
              </button>
              <button
                type="button"
                className="mc-btn mc-btn-secondary"
                data-testid="verify-mismatch"
                onClick={() => void service.confirmMismatch()}
              >
                They don't match
              </button>
            </div>
          </div>
        ) : (
          <div data-testid="verify-progress">
            <p className="mc-tagline">
              {phase === "requested" && !incoming
                ? "Open one of your other signed-in devices (e.g. Element) and accept the verification request there."
                : detail || "Working…"}
            </p>
            <div className="mc-status">
              <span className="mc-dot is-loading" />
              <span>{PHASE_LABEL[phase] ?? "Working…"}</span>
            </div>
          </div>
        )}

        {accepted && phase !== "verified" && phase !== "failed" && phase !== "cancelled" && (
          <button
            type="button"
            className="mc-btn mc-btn-secondary"
            data-testid="verify-cancel"
            onClick={close}
            disabled={busy && phase === "finishing"}
            style={S.cancel}
          >
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}

const PHASE_LABEL: Partial<Record<VerificationPhase, string>> = {
  idle: "Starting…",
  requested: "Waiting for your other device…",
  ready: "Request accepted…",
  sas: "Preparing the comparison…",
  confirming: "Waiting for the other device to confirm…",
  finishing: "Finalizing…",
};

const S: Record<string, React.CSSProperties> = {
  overlay: {
    position: "fixed",
    inset: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    background: "rgba(0,0,0,0.55)",
    padding: "1rem",
    zIndex: 21,
  },
  card: { maxWidth: 460, width: "100%", maxHeight: "90vh", overflowY: "auto" },
  emojiGrid: {
    display: "grid",
    gridTemplateColumns: "repeat(4, 1fr)",
    gap: "0.6rem",
    margin: "0.8rem 0",
  },
  emojiCell: { display: "flex", flexDirection: "column", alignItems: "center", gap: "0.2rem" },
  emojiSymbol: { fontSize: "1.8rem", lineHeight: 1 },
  emojiLabel: { fontSize: "0.75rem", textAlign: "center" },
  decimals: {
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
    fontSize: "1.4rem",
    textAlign: "center",
    margin: "1rem 0",
  },
  row: { display: "flex", gap: "0.6rem", flexWrap: "wrap" },
  error: { color: "var(--err)" },
  cancel: { width: "100%", marginTop: "0.6rem" },
};
