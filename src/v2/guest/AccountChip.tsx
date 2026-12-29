/**
 * The name chip and "Save this account" (ADR 0035 amendment 2, wireframe A3/A4). A player
 * without an account sees only their name in the top bar; the chip's menu offers saving
 * and signing out. Saving sets a password (provisioner `/v1/upgrade/password`), after which
 * the account is a normal marcade.app account. The UI never says "guest".
 */
import { useEffect, useRef, useState } from "react";
import { guestErrorText, guestInfo, keepGuestAccount } from "./guest";

/** True when the signed-in user is this browser's player that has not been saved yet. */
export function isUnkeptGuest(userId: string): boolean {
  const g = guestInfo();
  return !!g && g.userId === userId && !g.kept;
}

const OFFERED_KEY = "marcade.save-offered.v1";

/** Whether the one-time "Come back as …?" sheet is still due for this player. */
export function saveOfferDue(userId: string): boolean {
  if (!isUnkeptGuest(userId)) return false;
  try {
    return localStorage.getItem(OFFERED_KEY) !== userId;
  } catch {
    return false;
  }
}

export function markSaveOffered(userId: string): void {
  try {
    localStorage.setItem(OFFERED_KEY, userId);
  } catch {
    /* ignore */
  }
}

/**
 * The player's name: the profile's display name when known (it may have been
 * changed since "Play" picked one, and the dialog kept showing the old local
 * name), else the name stored at "Play".
 */
export function playerDisplayName(userId: string, profileName?: string | null): string {
  const p = profileName?.trim();
  if (p) return p;
  return guestInfo()?.userId === userId ? (guestInfo()?.name ?? "You") : "You";
}

/** The chip for an unsaved player; null for everyone else. */
export function AccountChip({
  userId,
  displayName,
  onSignOut,
}: {
  userId: string;
  /** The profile's display name, if loaded. */
  displayName?: string | null;
  onSignOut(): void;
}) {
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<null | "save" | "signout">(null);
  const [saved, setSaved] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !wrap.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  if (saved || !isUnkeptGuest(userId)) return null;
  const name = playerDisplayName(userId, displayName);
  return (
    <span className="v2-chip-wrap" ref={wrap}>
      <button type="button" className="v2-chip" data-testid="v2-name-chip" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {name}
      </button>
      {open && (
        <div className="v2-chip-menu" role="menu">
          <span className="v2-chip-name">{name}</span>
          <button type="button" role="menuitem" data-testid="v2-save-account" onClick={() => { setOpen(false); setDialog("save"); }}>
            Save this account
          </button>
          <button type="button" role="menuitem" data-testid="v2-chip-signout" onClick={() => { setOpen(false); setDialog("signout"); }}>
            Sign out
          </button>
        </div>
      )}
      {dialog && (
        <SaveAccountDialog
          userId={userId}
          displayName={displayName}
          reason={dialog === "signout" ? "signout" : "menu"}
          onSignOutAnyway={onSignOut}
          onClose={(ok) => {
            setDialog(null);
            if (ok) setSaved(true);
          }}
        />
      )}
    </span>
  );
}

/**
 * "Come back as Fluffy Llama?" — `offer` is the one-time sheet after playing, `menu` the
 * chip's entry, `signout` the warning before an unsaved account is signed out.
 */
export function SaveAccountDialog({
  userId,
  displayName,
  reason,
  onClose,
  onSignOutAnyway,
}: {
  userId: string;
  /** The profile's display name, if loaded (see playerDisplayName). */
  displayName?: string | null;
  reason: "offer" | "menu" | "signout";
  onClose: (saved: boolean) => void;
  onSignOutAnyway?: () => void;
}) {
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState(false);
  const name = playerDisplayName(userId, displayName);
  const localpart = userId.slice(1).split(":")[0];
  const server = userId.split(":").slice(1).join(":");
  const tooShort = pw.length > 0 && pw.length < 10;

  const save = async () => {
    setBusy(true);
    setErr("");
    try {
      await keepGuestAccount(pw);
      setSaved(true);
    } catch (e) {
      setErr(guestErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mc-modal-scrim" onClick={() => !busy && onClose(saved)}>
      <div className="mc-modal" role="dialog" aria-modal="true" aria-label="Save this account" data-testid="v2-save-dialog" onClick={(e) => e.stopPropagation()}>
        {saved ? (
          <>
            <h2 className="mc-modal-title">Saved 🎉</h2>
            <p>
              You’re {name} for good. To play on another device, sign in on <b>{server}</b> with the name{" "}
              <b className="v2-signin-name">{localpart}</b> and your password, here or in any Matrix app.
            </p>
            <div className="mc-modal-actions">
              <button type="button" className="mc-btn mc-btn-primary mc-btn-inline" onClick={() => onClose(true)}>
                Done
              </button>
            </div>
          </>
        ) : (
          <>
            <h2 className="mc-modal-title">{reason === "signout" ? `Sign out ${name}?` : `Come back as ${name}?`}</h2>
            <p className="v2-muted">
              {reason === "signout"
                ? `Without saving, ${name} and its rooms are gone once you sign out.`
                : "Save this account to play again tomorrow or on another device."}
            </p>
            <p className="v2-muted v2-small">
              Your sign-in name: <b className="v2-signin-name">{localpart}</b> on {server}
            </p>
            <input
              className="mc-input"
              type="password"
              autoComplete="new-password"
              placeholder="Password (10+ characters)"
              aria-label="Password"
              value={pw}
              onChange={(e) => setPw(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && pw.length >= 10 && !busy && void save()}
              disabled={busy}
            />
            {tooShort && <p className="mc-modal-err">At least 10 characters, please.</p>}
            {err && <p className="mc-modal-err">{err}</p>}
            <div className="mc-modal-actions">
              {reason === "signout" ? (
                <button type="button" className="mc-btn mc-btn-secondary mc-btn-inline" disabled={busy} onClick={() => onSignOutAnyway?.()}>
                  Sign out anyway
                </button>
              ) : (
                <button type="button" className="mc-btn mc-btn-secondary mc-btn-inline" disabled={busy} onClick={() => onClose(false)}>
                  Not now
                </button>
              )}
              <button type="button" className="mc-btn mc-btn-primary mc-btn-inline" data-testid="v2-save-submit" disabled={busy || pw.length < 10} onClick={() => void save()}>
                {busy ? "Saving…" : "Save account"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
