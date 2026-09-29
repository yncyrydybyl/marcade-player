/**
 * Settings dialog — session info, theme choice, widget-permission reset, E2EE
 * recovery entry point, and sign-out. All local; nothing here talks to the
 * network except sign-out (delegated to the caller).
 */
import { useState } from "react";
import { isDebugEnabled, setDebugEnabled } from "./debug";

/** Theme preference, persisted locally. Marcade defaults to dark. */
const THEME_KEY = "marcade.theme.v1";
export type ThemePref = "dark" | "light";

export function loadThemePref(): ThemePref {
  try {
    return localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

/** Apply (and persist) the theme by stamping <html data-theme=…>. */
export function applyThemePref(pref: ThemePref): void {
  try {
    localStorage.setItem(THEME_KEY, pref);
  } catch {
    /* not persisted — still applied for this session */
  }
  document.documentElement.dataset.theme = pref;
}

const CONSENT_PREFIX = "marcade.consent.v1.";

/** Remove all remembered widget-permission decisions; returns how many. */
function resetAllConsents(): number {
  try {
    const doomed: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(CONSENT_PREFIX)) doomed.push(k);
    }
    doomed.forEach((k) => localStorage.removeItem(k));
    return doomed.length;
  } catch {
    return 0;
  }
}

export function SettingsDialog(props: {
  session: string;
  deviceId: string;
  homeserver: string;
  onOpenRecovery: () => void;
  /** Present ⇒ another of the user's devices is available to verify against (emojis). */
  onOpenVerify?: () => void;
  onSignOut: () => void;
  onClose: () => void;
}) {
  const [theme, setTheme] = useState<ThemePref>(() => loadThemePref());
  const [consentMsg, setConsentMsg] = useState("");
  const [debug, setDebug] = useState(isDebugEnabled);

  const changeTheme = (pref: ThemePref) => {
    setTheme(pref);
    applyThemePref(pref);
  };

  return (
    <div className="mc-modal-scrim" onClick={props.onClose}>
      <div
        className="mc-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        data-testid="settings-dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mc-modal-head">
          <span className="mc-app-emoji" aria-hidden="true">
            ⚙️
          </span>
          <div>
            <h3 className="mc-modal-title">Settings</h3>
            <p className="mc-tab-sub">Session, appearance, permissions.</p>
          </div>
        </div>

        <div className="mc-settings-body">
          <section className="mc-settings-group">
            <h4>Session</h4>
            <dl className="mc-kv">
              <dt>User</dt>
              <dd title={props.session}>{props.session || "—"}</dd>
              <dt>Device</dt>
              <dd>{props.deviceId || "—"}</dd>
              <dt>Homeserver</dt>
              <dd>{props.homeserver}</dd>
            </dl>
          </section>

          <section className="mc-settings-group">
            <h4>Appearance</h4>
            <div className="mc-seg">
              <button
                type="button"
                className={`mc-seg-btn ${theme === "dark" ? "is-on" : ""}`}
                onClick={() => changeTheme("dark")}
              >
                Dark
              </button>
              <button
                type="button"
                className={`mc-seg-btn ${theme === "light" ? "is-on" : ""}`}
                onClick={() => changeTheme("light")}
              >
                Light
              </button>
            </div>
          </section>

          <section className="mc-settings-group">
            <h4>Widget permissions</h4>
            <p className="mc-tab-sub">
              Widgets remember what you allowed them. Reset to be asked again on next open.
            </p>
            <button
              type="button"
              className="mc-btn mc-btn-secondary mc-btn-inline"
              data-testid="consent-reset"
              onClick={() => {
                const n = resetAllConsents();
                setConsentMsg(n > 0 ? `Cleared ${n} remembered decision${n === 1 ? "" : "s"}.` : "Nothing to clear.");
              }}
            >
              Reset all widget permissions
            </button>
            {consentMsg && <p className="mc-tab-sub">{consentMsg}</p>}
          </section>

          <section className="mc-settings-group">
            <h4>Encryption</h4>
            <p className="mc-tab-sub">
              Can’t read encrypted rooms on this device? Verify it by comparing emojis with
              another of your signed-in devices, or with your recovery key.
            </p>
            {props.onOpenVerify && (
              <button
                type="button"
                className="mc-btn mc-btn-primary mc-btn-inline"
                data-testid="settings-verify-device"
                onClick={props.onOpenVerify}
              >
                Verify with another device
              </button>
            )}{" "}
            <button
              type="button"
              className="mc-btn mc-btn-secondary mc-btn-inline"
              data-testid="settings-verify-recovery"
              onClick={props.onOpenRecovery}
            >
              Verify with recovery key
            </button>
          </section>

          <section className="mc-settings-group">
            <h4>Debug</h4>
            <p className="mc-tab-sub">
              Shows widget parameters and the live widget-api message log in the widget view.
            </p>
            <div className="mc-seg">
              <button
                type="button"
                className={`mc-seg-btn ${!debug ? "is-on" : ""}`}
                data-testid="debug-off"
                onClick={() => {
                  setDebug(false);
                  setDebugEnabled(false);
                }}
              >
                Off
              </button>
              <button
                type="button"
                className={`mc-seg-btn ${debug ? "is-on" : ""}`}
                data-testid="debug-on"
                onClick={() => {
                  setDebug(true);
                  setDebugEnabled(true);
                }}
              >
                On
              </button>
            </div>
          </section>

          <section className="mc-settings-group">
            <h4>Account</h4>
            <button
              type="button"
              className="mc-btn mc-btn-secondary mc-btn-inline"
              data-testid="logout"
              onClick={props.onSignOut}
            >
              Sign out
            </button>
          </section>
        </div>

        <div className="mc-modal-actions">
          <button type="button" className="mc-btn mc-btn-primary mc-btn-inline" onClick={props.onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
