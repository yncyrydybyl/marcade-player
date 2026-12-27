/**
 * Play without an account (ADR 0035 amendment 2, wireframe A1/A2): the link is the
 * invitation, the only question is a name. No "guest", no choice of methods; signing in
 * with Matrix is a link below. While the account is made, one progress line.
 */
import { useEffect, useState } from "react";
import { fetchStoreCatalog, mergeCatalog, type WidgetApp } from "../../apps/catalog";
import { AppGlyph, storeIconUrl } from "../ui";
import { rollName, type GuestPhase } from "./guest";

const PROGRESS: Record<GuestPhase, number> = { key: 0.25, puzzle: 0.55, account: 0.85 };

/** The app an invite link points at, looked up in the store catalog (null while unknown). */
function useInviteApp(appId: string | null): WidgetApp | null {
  const [app, setApp] = useState<WidgetApp | null>(null);
  useEffect(() => {
    if (!appId) return;
    const ac = new AbortController();
    void fetchStoreCatalog(ac.signal).then((store) => setApp(mergeCatalog(store).find((a) => a.id === appId) ?? null));
    return () => ac.abort();
  }, [appId]);
  return app;
}

export function PlayJoin(props: {
  /** The Matrix engine is loaded; Play needs it. */
  ready: boolean;
  busy: boolean;
  phase: GuestPhase | null;
  error: string;
  /** The app the link opens (`/r/<room>/<widget>` or `/a/<app>`), if any. */
  appId: string | null;
  /** Who sent the link (`?by=`), shown as a greeting only. */
  inviter: string | null;
  onPlay(displayName: string): void;
  onSignIn(): void;
}) {
  const app = useInviteApp(props.appId);
  const [first] = useState(rollName);
  const [name, setName] = useState(first.name);
  const [emoji, setEmoji] = useState(first.emoji);
  const reroll = () => {
    const r = rollName();
    setName(r.name);
    setEmoji(r.emoji);
  };
  const display = name.trim() ? `${name.trim()} ${emoji}` : "";
  const invited = !!props.appId;
  const canPlay = !!display && !props.busy && props.ready;
  const play = () => canPlay && props.onPlay(display);

  if (props.busy) {
    const p = props.phase ? PROGRESS[props.phase] : 0.1;
    return (
      <div className="v2-play v2-play-busy" data-testid="play-progress">
        {invited && <AppGlyph name={app?.name ?? "App"} emoji={app ? app.emoji : "🎲"} icon={app ? storeIconUrl(app) : undefined} size={72} />}
        <h1 className="mc-title">Getting you in…</h1>
        <div className="v2-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p * 100)}>
          <span style={{ width: `${Math.round(p * 100)}%` }} />
        </div>
        <p className="mc-muted">
          {name.trim()} {props.inviter ? `joins ${props.inviter}’s game` : "is on the way"}
        </p>
      </div>
    );
  }

  return (
    <div className="v2-play" data-testid="play-join">
      {invited ? (
        <>
          <AppGlyph name={app?.name ?? "App"} emoji={app ? app.emoji : "🎲"} icon={app ? storeIconUrl(app) : undefined} size={80} />
          <h1 className="mc-title" data-testid="play-app-name">
            {app?.name ?? "Let’s play"}
          </h1>
          <p className="mc-tagline">{props.inviter ? `${props.inviter} invited you to play` : (app?.tagline ?? "You’re invited to play")}</p>
        </>
      ) : (
        <>
          <h1 className="mc-title">Play apps together</h1>
          <p className="mc-tagline">Little apps and games you run in a room with friends. Try it, no sign-up.</p>
        </>
      )}
      <label className="v2-play-label" htmlFor="play-name">
        What should everyone call you?
      </label>
      <div className="v2-guest-name">
        <span className="v2-play-emoji" aria-hidden="true">
          {emoji}
        </span>
        <input
          id="play-name"
          className="mc-input"
          data-testid="guest-name"
          value={name}
          maxLength={40}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && play()}
          autoComplete="nickname"
        />
        <button type="button" className="v2-dice" onClick={reroll} title="Roll another name" aria-label="Roll another name">
          🎲
        </button>
      </div>
      <button type="button" className="mc-btn mc-btn-primary v2-guest-go" data-testid="guest-go" disabled={!canPlay} onClick={play}>
        {!props.ready ? "Loading…" : invited ? "Play" : "Try it"}
      </button>
      <p className="mc-muted v2-play-note">No account, no password.</p>
      {props.error && (
        <p className="mc-error" role="alert">
          {props.error}
        </p>
      )}
      <hr className="v2-play-rule" />
      <button type="button" className="mc-linkbtn" data-testid="play-signin" onClick={props.onSignIn}>
        I have a Matrix account
      </button>
    </div>
  );
}
