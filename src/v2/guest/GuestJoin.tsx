/**
 * "Join as guest" (ADR 0035 § 3): a playful name, a 🎲 to reroll, one button.
 * The install key and proof of work run while the visitor is still picking a name
 * would be nicer still; for now they run after "Let's go" (~1–2 s on a phone).
 */
import { useState } from "react";
import { rollName, type GuestPhase } from "./guest";

const PHASE_TEXT: Record<GuestPhase, string> = {
  key: "Making you a key…",
  puzzle: "Solving a tiny puzzle (keeps the bots out)…",
  account: "Setting up your guest account…",
};

export function GuestJoin(props: {
  busy: boolean;
  phase: GuestPhase | null;
  error: string;
  onJoin(displayName: string): void;
  onBack(): void;
}) {
  const [first] = useState(rollName);
  const [name, setName] = useState(first.name);
  const [emoji, setEmoji] = useState(first.emoji);
  const reroll = () => {
    const r = rollName();
    setName(r.name);
    setEmoji(r.emoji);
  };
  const display = name.trim() ? `${name.trim()} ${emoji}` : "";
  return (
    <div className="v2-guest" data-testid="guest-join">
      <button type="button" className="mc-linkbtn" onClick={props.onBack} disabled={props.busy}>
        ← I have a Matrix account
      </button>
      <h1 className="mc-title">Join as a guest</h1>
      <p className="mc-tagline">No account, no password. Pick a name, and you’re in.</p>
      <div className="v2-guest-avatar" aria-hidden="true">
        {emoji}
      </div>
      <div className="v2-guest-name">
        <input
          className="mc-input"
          data-testid="guest-name"
          value={name}
          maxLength={40}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && display && !props.busy && props.onJoin(display)}
          aria-label="Your name"
          disabled={props.busy}
        />
        <button
          type="button"
          className="v2-dice"
          onClick={reroll}
          disabled={props.busy}
          title="Roll another name"
          aria-label="Roll another name"
        >
          🎲
        </button>
      </div>
      <button
        type="button"
        className="mc-btn mc-btn-primary v2-guest-go"
        data-testid="guest-go"
        disabled={!display || props.busy}
        onClick={() => props.onJoin(display)}
      >
        {props.busy ? "Just a moment…" : "Let’s go"}
      </button>
      {props.busy && props.phase && <p className="mc-muted">{PHASE_TEXT[props.phase]}</p>}
      {props.error && (
        <p className="mc-error" role="alert">
          {props.error}
        </p>
      )}
      <p className="mc-hint">
        Guest accounts live on marcade.app and can join rooms made for guests. You can keep yours later
        with a password; otherwise it is cleaned up after a while.
      </p>
    </div>
  );
}
