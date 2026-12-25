/**
 * The sign-in experience (ADR 0012). Marcade does nothing without a signed-in
 * Matrix session, so instead of a card inside the workspace this is the whole
 * page until a client exists. Three steps:
 *
 *   choose  → two ways in: scan a QR code with the phone (recommended, hands
 *             over the encryption keys too) or sign in with the homeserver (SSO,
 *             followed by the unlock step — recovery key or emoji verification).
 *   qr      → the QR is shown immediately against the configured homeserver;
 *             the server can be changed from a small link, which restarts it.
 *   sso     → homeserver field (with .well-known discovery) + SSO button.
 *
 * Purely presentational: all state and FFI calls stay in App.tsx, which passes
 * the bits below. Test ids are kept stable for the e2e suite (`login-card`,
 * `qr-login`, `sso-login`, `qr-phase`, `qr-ready`, `qr-image`, `check-code-*`,
 * `user-code`, `homeserver-input`, `homeserver-status`, `bindings-status`).
 */
import { useId, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { suggestHomeservers } from "./homeservers";

export type SignInMethod = "choose" | "qr" | "sso" | "guest";

export interface HomeserverField {
  /** What the user typed; "" means the default shown as {@link placeholder}. */
  value: string;
  /** The deployment's default homeserver, used while the field is empty. */
  placeholder: string;
  onChange(v: string): void;
  onBlur(): void;
  status: { kind: "checking" | "error"; text: string } | null;
  /** Resolved client-API base URL for the current input, or "" while unknown. */
  resolved: string;
  disabled: boolean;
}

export interface QrState {
  phase: string;
  image: string;
  checkCode: {
    visible: boolean;
    value: string;
    onChange(v: string): void;
    onSubmit(): void;
    status: string;
    inputRef: RefObject<HTMLInputElement | null>;
  };
  /** Check code accepted, still waiting for the phone. */
  sent: boolean;
  /** The RFC 8628 user code the phone's consent page asks for. */
  userCode: string;
}

export interface SignInScreenProps {
  bindings: "loading" | "ready" | "missing";
  bindingsLabel: string;
  method: SignInMethod;
  busy: boolean;
  error: string;
  homeserver: HomeserverField;
  qr: QrState;
  /** The homeserver field is folded away on the QR step; this shows it. */
  qrShowHomeserver: boolean;
  onChooseQr(): void;
  onChooseSso(): void;
  onBack(): void;
  onToggleQrHomeserver(): void;
  onRestartQr(): void;
  onStartSso(): void;
  onHelp(): void;
  /** v2 (ADR 0035): offer "Join as guest" first; `guestView` is shown for method "guest". */
  onChooseGuest?(): void;
  guestView?: ReactNode;
}

/** Human labels for the SDK's QR phases (raw phase kept in `data-phase`). */
const PHASE_LABEL: Record<string, string> = {
  starting: "Preparing…",
  "qr-ready": "Waiting for your phone to scan",
  "qr-scanned": "Scanned — now the two digits",
  "waiting-for-token": "Approve the sign-in on your phone",
  "syncing-secrets": "Receiving your encryption keys…",
  done: "Signed in",
};

function HomeserverInput({ hs, testId = "homeserver-input" }: { hs: HomeserverField; testId?: string }) {
  const typed = hs.value.trim() || hs.placeholder;
  const note = hs.status?.text ?? (hs.resolved && hs.resolved !== `https://${typed}` ? hs.resolved : "");
  // Type-ahead (#10): well-known servers matching what was typed. The list
  // floats over the content below, so it never moves the Continue button.
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const suggestions = open ? suggestHomeservers(hs.value) : [];
  const listId = useId();
  const pick = (name: string) => {
    hs.onChange(name);
    setOpen(false);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (suggestions.length === 0) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((i) => (i + step + suggestions.length) % suggestions.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      pick(suggestions[Math.min(active, suggestions.length - 1)]!);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  };
  return (
    <label className="mc-hs-row">
      <span className="mc-block-label">Homeserver</span>
      <span className="mc-hs-combo">
        <input
          className="mc-hs-input"
          data-testid={testId}
          value={hs.value}
          onChange={(e) => {
            hs.onChange(e.target.value);
            setOpen(true);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          onBlur={() => {
            setOpen(false);
            hs.onBlur();
          }}
          disabled={hs.disabled}
          spellCheck={false}
          autoCapitalize="none"
          autoComplete="off"
          inputMode="url"
          placeholder={hs.placeholder}
          role="combobox"
          aria-expanded={suggestions.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={suggestions.length > 0 ? `${listId}-${active}` : undefined}
        />
        {suggestions.length > 0 && (
          <ul className="mc-hs-suggestions" id={listId} role="listbox" data-testid="server-suggestions">
            {suggestions.map((name, i) => (
              <li
                key={name}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                className={i === active ? "is-active" : ""}
                // mousedown, not click: keep focus in the field (blur would close the list first)
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(name);
                }}
                onMouseEnter={() => setActive(i)}
              >
                {name}
              </li>
            ))}
          </ul>
        )}
      </span>
      {/* Always rendered, one line reserved: the lookup starts on blur, i.e. on
          the mousedown of "Continue", and a line appearing here pushed the
          button away before mouseup, so that first click got lost. */}
      <span
        className={`mc-hs-status${hs.status?.kind === "error" ? " mc-hs-status-error" : ""}`}
        data-testid={note ? "homeserver-status" : undefined}
        aria-live="polite"
      >
        {note}
      </span>
    </label>
  );
}

export function SignInScreen(props: SignInScreenProps) {
  const { bindings, method, busy, error, homeserver, qr } = props;
  const ready = bindings === "ready";

  return (
    <main className="mc-app mc-signin">
      <header className="mc-signin-head">
        <div className="mc-brand mc-brand-sm">
          <span className="mc-logo" aria-hidden="true" />
          <span className="mc-title mc-title-sm">Marcade</span>
        </div>
        <div className="mc-topbar-right">
          <span className={`mc-dot is-${bindings}`} aria-hidden="true" />
          <span className="mc-bindings" data-testid="bindings-status">
            {props.bindingsLabel}
          </span>
          <button
            type="button"
            className="mc-iconbtn"
            title="Help"
            aria-label="Help"
            data-testid="help-open"
            onClick={props.onHelp}
          >
            ?
          </button>
        </div>
      </header>

      <div className="mc-signin-body">
        <div className="mc-card mc-login" data-testid="login-card">
          {method === "choose" && (
            <>
              <h1 className="mc-title">Sign in to Marcade</h1>
              <p className="mc-tagline">
                Marcade shows your Matrix rooms and runs collaborative apps inside them. Nothing
                here works until you sign in with your Matrix account.
              </p>
              {!ready ? (
                <p className="mc-muted" data-testid="signin-loading">
                  Loading the Matrix engine…
                </p>
              ) : (
                <div className="mc-options">
                  {props.onChooseGuest && (
                    <button
                      type="button"
                      className="mc-option mc-option-guest"
                      data-testid="guest-login"
                      onClick={props.onChooseGuest}
                      disabled={busy}
                    >
                      <span className="mc-option-badge">No account needed</span>
                      <span className="mc-option-title">Join as a guest 🎲</span>
                      <span className="mc-option-sub">
                        Pick a fun name and you’re in, in seconds. Works in rooms made for guests.
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="mc-option"
                    data-testid="qr-login"
                    onClick={props.onChooseQr}
                    disabled={busy}
                  >
                    <span className="mc-option-badge">Recommended</span>
                    <span className="mc-option-title">Scan a QR code with your phone</span>
                    <span className="mc-option-sub">
                      Element X on your phone signs this device in and hands over your encryption
                      keys. Nothing else to set up.
                    </span>
                  </button>
                  <button
                    type="button"
                    className="mc-option"
                    data-testid="sso-login"
                    onClick={props.onChooseSso}
                    disabled={busy}
                  >
                    <span className="mc-option-title">Sign in with your homeserver</span>
                    <span className="mc-option-sub">
                      Use your account’s own sign-in page. Afterwards you unlock your encrypted
                      messages with your recovery key, or by comparing emojis with another of your
                      devices.
                    </span>
                  </button>
                </div>
              )}
            </>
          )}

          {method === "qr" && (
            <>
              <button type="button" className="mc-linkbtn" data-testid="signin-back" onClick={props.onBack}>
                ← Other ways to sign in
              </button>
              <h1 className="mc-title">Scan with your phone</h1>
              <ol className="mc-steps">
                <li>Open Element X on your phone.</li>
                <li>Settings → Sessions → “Link new device”.</li>
                <li>Point the camera at this code, then type the two digits it shows here.</li>
              </ol>

              {qr.image ? (
                <div className="mc-qr">
                  <div className="mc-qr-frame">
                    <img data-testid="qr-image" src={qr.image} alt="Login QR code" width={320} height={320} />
                  </div>
                </div>
              ) : (
                <p className="mc-muted">Preparing your QR code…</p>
              )}
              <span className="mc-phase" data-testid="qr-phase" data-phase={qr.phase}>
                {PHASE_LABEL[qr.phase] ?? qr.phase}
              </span>
              {qr.image && (
                <p className="mc-hint" data-testid="qr-ready">
                  The code renews itself every 45 seconds until it’s scanned.
                </p>
              )}

              {qr.checkCode.visible && (
                <div className="mc-block">
                  <p className="mc-block-label">Enter the two digits shown on your phone:</p>
                  <div className="mc-pin-row">
                    <input
                      ref={qr.checkCode.inputRef}
                      className="mc-pin-input"
                      data-testid="check-code-input"
                      value={qr.checkCode.value}
                      onChange={(e) => qr.checkCode.onChange(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") qr.checkCode.onSubmit();
                      }}
                      inputMode="numeric"
                      maxLength={2}
                      placeholder="00"
                    />
                    <button
                      type="button"
                      className="mc-btn mc-btn-secondary"
                      data-testid="check-code-submit"
                      disabled={qr.checkCode.status === "sending" || qr.checkCode.value.length === 0}
                      onClick={qr.checkCode.onSubmit}
                    >
                      Confirm
                    </button>
                    <span className="mc-code-status" data-testid="check-code-status">
                      {qr.checkCode.status}
                    </span>
                  </div>
                </div>
              )}

              {qr.sent && !qr.userCode && (
                <p className="mc-sent" data-testid="check-code-status">
                  Code sent — waiting for your phone…
                </p>
              )}

              {qr.userCode && (
                <div className="mc-usercode" data-testid="user-code">
                  <p>
                    Your phone now asks for this code. Type it there, approve the sign-in, and then
                    switch straight back to Element X so it can finish:
                  </p>
                  <strong className="mc-usercode-value">{qr.userCode}</strong>
                  <p className="mc-hint">
                    Don’t linger: the server keeps this sign-in open only for a limited time (one
                    minute on a stock Synapse), and if it runs out you’ll need to start over.
                  </p>
                </div>
              )}

              <div className="mc-hs-inline">
                <span className="mc-muted">
                  Using{" "}
                  <span data-testid="qr-homeserver">
                    {homeserver.resolved || homeserver.value.trim() || homeserver.placeholder}
                  </span>
                </span>
                <button
                  type="button"
                  className="mc-linkbtn"
                  data-testid="qr-change-homeserver"
                  onClick={props.onToggleQrHomeserver}
                >
                  {props.qrShowHomeserver ? "Keep" : "Change"}
                </button>
              </div>
              {props.qrShowHomeserver && (
                <div className="mc-block">
                  <HomeserverInput hs={homeserver} />
                  <button
                    type="button"
                    className="mc-btn mc-btn-secondary mc-btn-inline"
                    data-testid="qr-restart"
                    onClick={props.onRestartQr}
                  >
                    Use this server
                  </button>
                </div>
              )}
            </>
          )}

          {method === "guest" && props.guestView}

          {method === "sso" && (
            <>
              <button type="button" className="mc-linkbtn" data-testid="signin-back" onClick={props.onBack}>
                ← Other ways to sign in
              </button>
              <h1 className="mc-title">Sign in with your homeserver</h1>
              <p className="mc-tagline">
                Enter the server your account lives on. You’ll sign in on its own page in a
                pop-up window.
              </p>
              <HomeserverInput hs={homeserver} />
              <button
                type="button"
                className="mc-btn mc-btn-primary"
                data-testid="sso-continue"
                onClick={props.onStartSso}
                disabled={busy}
              >
                {busy ? "Signing in…" : "Continue"}
              </button>
              <p className="mc-hint">
                What happens next: this kind of sign-in doesn’t transfer your encryption keys. Right
                after it you’ll unlock your encrypted messages with your recovery key, or by
                comparing emojis with another signed-in device.
              </p>
            </>
          )}

          {error && method !== "guest" && (
            <pre className="mc-error" data-testid="bindings-error">
              {error}
            </pre>
          )}
        </div>
      </div>
    </main>
  );
}
