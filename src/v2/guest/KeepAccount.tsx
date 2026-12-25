/**
 * "Keep this account?" (ADR 0035 § 4): a guest sets a password and the account becomes a
 * normal marcade.app account — no longer limited to guest rooms, usable from any Matrix app.
 */
import { useState } from "react";
import { guestErrorText, guestInfo, keepGuestAccount } from "./guest";

/** True when the signed-in user is this browser's guest that has not been kept yet. */
export function isUnkeptGuest(userId: string): boolean {
  const g = guestInfo();
  return !!g && g.userId === userId && !g.kept;
}

export function KeepAccountButton({ userId }: { userId: string }) {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
  if (done || !isUnkeptGuest(userId)) return null;
  return (
    <>
      <button type="button" className="mc-tabbtn v2-keep" data-testid="v2-keep-account" onClick={() => setOpen(true)}>
        Guest · Keep this account
      </button>
      {open && (
        <KeepAccountDialog
          userId={userId}
          onClose={(kept) => {
            setOpen(false);
            if (kept) setDone(true);
          }}
        />
      )}
    </>
  );
}

function KeepAccountDialog({ userId, onClose }: { userId: string; onClose: (kept: boolean) => void }) {
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [kept, setKept] = useState(false);
  const localpart = userId.slice(1).split(":")[0];
  const server = userId.split(":").slice(1).join(":");
  const tooShort = pw.length > 0 && pw.length < 10;
  const mismatch = pw2.length > 0 && pw !== pw2;

  const save = async () => {
    setBusy(true);
    setErr("");
    try {
      await keepGuestAccount(pw);
      setKept(true);
    } catch (e) {
      setErr(guestErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mc-modal-scrim" onClick={() => !busy && onClose(kept)}>
      <div className="mc-modal" role="dialog" aria-modal="true" aria-label="Keep this account" onClick={(e) => e.stopPropagation()}>
        {kept ? (
          <>
            <h2 className="mc-modal-title">It’s yours now 🎉</h2>
            <p>
              Sign in from any Matrix app (for example Element X) on <b>{server}</b> with the username{" "}
              <b>{localpart}</b> and your new password. Your account can now join rooms anywhere.
            </p>
            <div className="mc-modal-actions">
              <button type="button" className="mc-btn mc-btn-primary mc-btn-inline" onClick={() => onClose(true)}>
                Done
              </button>
            </div>
          </>
        ) : (
          <>
            <h2 className="mc-modal-title">Keep this account?</h2>
            <p className="v2-muted">
              Right now you’re a guest: you can only join rooms made for guests, and the account is cleaned
              up after a while. With a password it becomes a normal Matrix account, <b>{userId}</b>.
            </p>
            <input
              className="mc-input"
              type="password"
              autoComplete="new-password"
              placeholder="New password (10+ characters)"
              value={pw}
              onChange={(e) => setPw(e.target.value)}
              disabled={busy}
            />
            <input
              className="mc-input"
              type="password"
              autoComplete="new-password"
              placeholder="Same password again"
              value={pw2}
              onChange={(e) => setPw2(e.target.value)}
              disabled={busy}
              style={{ marginTop: "0.5rem" }}
            />
            {(tooShort || mismatch) && (
              <p className="mc-modal-err">{tooShort ? "At least 10 characters, please." : "The two passwords differ."}</p>
            )}
            {err && <p className="mc-modal-err">{err}</p>}
            <div className="mc-modal-actions">
              <button type="button" className="mc-btn mc-btn-secondary mc-btn-inline" disabled={busy} onClick={() => onClose(false)}>
                Not now
              </button>
              <button
                type="button"
                className="mc-btn mc-btn-primary mc-btn-inline"
                disabled={busy || pw.length < 10 || pw !== pw2}
                onClick={() => void save()}
              >
                {busy ? "Saving…" : "Keep it"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
