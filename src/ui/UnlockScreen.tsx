/**
 * Second half of a homeserver (SSO) sign-in (ADR 0012): the device is signed in
 * but holds no encryption keys, so the workspace would show undecryptable
 * rooms. This full-page step offers the two ways to get the keys — the
 * recovery key, or an emoji verification with another signed-in device — and
 * a de-emphasised skip. The dialogs themselves are mounted by App.tsx (passed
 * as children) so they keep working exactly as in the workspace.
 */
import type { ReactNode } from "react";

export interface UnlockScreenProps {
  userId: string;
  /** Another cross-signed device exists → emoji verification is possible. */
  canVerifyWithDevice: boolean;
  /** Still finding out whether other devices exist. */
  checking: boolean;
  onRecoveryKey(): void;
  onVerifyWithDevice(): void;
  onSkip(): void;
  onSignOut(): void;
  error?: string;
  children?: ReactNode;
}

export function UnlockScreen(props: UnlockScreenProps) {
  return (
    <main className="mc-app mc-signin">
      <header className="mc-signin-head">
        <div className="mc-brand mc-brand-sm">
          <span className="mc-logo" aria-hidden="true" />
          <span className="mc-title mc-title-sm">Marcade</span>
        </div>
        <div className="mc-topbar-right">
          <span className="mc-muted" data-testid="session-user">
            {props.userId}
          </span>
          <button
            type="button"
            className="mc-btn mc-btn-secondary mc-btn-inline"
            data-testid="unlock-signout"
            onClick={props.onSignOut}
          >
            Sign out
          </button>
        </div>
      </header>

      <div className="mc-signin-body">
        <div className="mc-card mc-login" data-testid="unlock-screen">
          <h1 className="mc-title">Unlock your encrypted messages</h1>
          <p className="mc-tagline">
            You’re signed in, but this device doesn’t have your encryption keys yet, so encrypted
            rooms would stay unreadable. Get the keys one of these ways:
          </p>
          <div className="mc-options">
            <button
              type="button"
              className="mc-option"
              data-testid="unlock-recovery"
              onClick={props.onRecoveryKey}
            >
              <span className="mc-option-title">I have my recovery key</span>
              <span className="mc-option-sub">
                The long key you saved when you set up secure backup. Enter it once; the keys are
                restored from your backup.
              </span>
            </button>
            <button
              type="button"
              className="mc-option"
              data-testid="unlock-verify"
              onClick={props.onVerifyWithDevice}
              disabled={!props.canVerifyWithDevice}
            >
              <span className="mc-option-title">I don’t have a recovery key — verify with emojis</span>
              <span className="mc-option-sub">
                {props.checking
                  ? "Checking for your other devices…"
                  : props.canVerifyWithDevice
                    ? "Compare a row of emojis with another of your signed-in devices (for example Element X on your phone). It then sends this device the keys."
                    : "Needs another signed-in, verified device — none was found on your account right now."}
              </span>
            </button>
          </div>
          <button type="button" className="mc-linkbtn mc-unlock-skip" data-testid="unlock-skip" onClick={props.onSkip}>
            Skip for now — I know encrypted rooms won’t be readable
          </button>
          {props.error && (
            <pre className="mc-error" data-testid="bindings-error">
              {props.error}
            </pre>
          )}
        </div>
      </div>
      {props.children}
    </main>
  );
}
