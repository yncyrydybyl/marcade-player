/**
 * "Market Wishes" tab — suggest apps you'd like to see. Wishes live as issues in
 * a public GitHub repo; once an app is built it shows up in the Apps tab. The
 * form opens a pre-filled GitHub "new issue" so no token/backend is needed here.
 */
import { useState } from "react";

// The GitHub repo backing app wishes (issues). Kept in one place.
export const MARKET_WISHES_REPO = "yncyrydybyl/marcade-market-wishes";

export function WishesTab() {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");

  const newIssueUrl = () => {
    const params = new URLSearchParams({
      title: title ? `App wish: ${title}` : "App wish",
      body:
        body ||
        "**What app would you like?**\n\n**What should it do?**\n\n**Similar to / inspiration:**\n",
      labels: "app-wish",
    });
    return `https://github.com/${MARKET_WISHES_REPO}/issues/new?${params.toString()}`;
  };

  const submit = () => window.open(newIssueUrl(), "_blank", "noopener,noreferrer");

  return (
    <div className="mc-tab" data-testid="wishes-tab">
      <div className="mc-tab-head">
        <div>
          <h2 className="mc-tab-title">Market wishes</h2>
          <p className="mc-tab-sub">
            Missing an app? Describe it — wishes become issues, and once built they appear under Apps.
          </p>
        </div>
        <a
          className="mc-btn mc-btn-ghost mc-btn-link"
          href={`https://github.com/${MARKET_WISHES_REPO}/issues`}
          target="_blank"
          rel="noopener noreferrer"
        >
          Browse wishes ↗
        </a>
      </div>

      <div className="mc-wish">
        <label className="mc-field">
          <span>App name / idea</span>
          <input
            className="mc-input"
            placeholder="e.g. Shared Kanban board"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <label className="mc-field">
          <span>What should it do?</span>
          <textarea
            className="mc-input mc-textarea"
            rows={5}
            placeholder="Describe the app, what it should do, and any similar tools for inspiration."
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        </label>
        <div className="mc-modal-actions">
          <button
            type="button"
            className="mc-btn mc-btn-primary mc-btn-inline"
            onClick={submit}
            disabled={!title.trim()}
          >
            Open wish on GitHub ↗
          </button>
        </div>
        <p className="mc-muted mc-fineprint">
          Opens a pre-filled issue in <code>{MARKET_WISHES_REPO}</code>. You'll review and submit it there.
        </p>
      </div>
    </div>
  );
}
