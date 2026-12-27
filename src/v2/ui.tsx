/**
 * Small v2 building blocks: app icon, room picker (ADR 0020, first cut), share dialog.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import { hueOf } from "../ui/WidgetIcon";
import type { RoomSummary } from "../matrix/api";

/** Store icon for apps hosted on marcade.store (its listing page serves `icon.png`). */
export function storeIconUrl(app?: { id: string; url: string }): string | undefined {
  return app && app.url.startsWith("https://marcade.store/apps/")
    ? `https://marcade.store/${encodeURIComponent(app.id)}/icon.png`
    : undefined;
}

export function AppGlyph({
  name,
  emoji,
  icon,
  size = 44,
}: {
  name: string;
  emoji?: string;
  icon?: string;
  size?: number;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [icon]);
  if (icon && !failed) {
    return (
      <img
        className="v2-glyph v2-glyph-img"
        src={icon}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        onError={() => setFailed(true)}
      />
    );
  }
  const hue = hueOf(name);
  const glyph = emoji && emoji !== "🧩" ? emoji : (name.trim()[0] ?? "?").toUpperCase();
  return (
    <span
      className="v2-glyph"
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        fontSize: size * 0.5,
        background: `linear-gradient(135deg, hsl(${hue} 70% 55%), hsl(${(hue + 40) % 360} 70% 45%))`,
      }}
    >
      {glyph}
    </span>
  );
}

const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * Keyboard-first room picker: type to filter, ↑/↓ to move, Enter to pick, Esc to close.
 * "New room" is always the last option.
 */
export function RoomPicker({
  rooms,
  title,
  loading,
  onPick,
  onClose,
}: {
  rooms: RoomSummary[];
  title: string;
  loading?: boolean;
  onPick: (target: { roomId: string } | { newRoom: string }) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const list = useMemo(() => {
    const n = norm(q.trim());
    const hits = n ? rooms.filter((r) => norm(r.name || r.id).includes(n) || r.id.includes(q.trim())) : rooms;
    return hits.slice(0, 200);
  }, [rooms, q]);
  const options = list.length + 1; // + "New room"
  const pick = (k: number) => {
    if (k < list.length) onPick({ roomId: list[k]!.id });
    else onPick({ newRoom: q.trim() || title });
  };
  return (
    <div className="mc-modal-scrim" onClick={onClose}>
      <div
        className="mc-modal v2-picker"
        role="dialog"
        aria-modal="true"
        aria-label="Choose a room"
        data-testid="v2-room-picker"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
          else if (e.key === "ArrowDown") {
            e.preventDefault();
            setI((x) => Math.min(x + 1, options - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setI((x) => Math.max(x - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            pick(i);
          }
        }}
      >
        <div className="mc-modal-head">
          <h2 className="mc-modal-title">Add {title} to…</h2>
        </div>
        <input
          ref={input}
          className="mc-input"
          placeholder={loading ? "Loading your rooms…" : `Filter ${rooms.length} rooms`}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setI(0);
          }}
          data-testid="v2-room-filter"
        />
        <ul className="v2-picker-list" role="listbox">
          {list.map((r, k) => (
            <li
              key={r.id}
              role="option"
              aria-selected={k === i}
              className={k === i ? "is-active" : ""}
              onMouseEnter={() => setI(k)}
              onClick={() => pick(k)}
            >
              <span className="v2-picker-name">{r.name || r.id}</span>
              {r.widgets.length > 0 && (
                <span className="v2-muted">
                  {r.widgets.length} app{r.widgets.length === 1 ? "" : "s"}
                </span>
              )}
            </li>
          ))}
          <li
            role="option"
            aria-selected={i === list.length}
            className={`v2-picker-new ${i === list.length ? "is-active" : ""}`}
            onMouseEnter={() => setI(list.length)}
            onClick={() => pick(list.length)}
            data-testid="v2-room-new"
          >
            ＋ New room “{q.trim() || title}”
          </li>
        </ul>
        <p className="v2-muted v2-small">Everyone in the room will see the app.</p>
      </div>
    </div>
  );
}

/**
 * Share sheet. `invite` makes it the "Invite people" sheet (ADR 0035 amd. 2): `"anyone"`
 * for a room anyone can join (B2); `matrixOnly` for a room on another server, which says
 * so up front and offers a room anyone can join instead (B3).
 */
export function ShareDialog({
  url,
  title,
  onClose,
  invite,
}: {
  url: string;
  title: string;
  onClose: () => void;
  invite?: "anyone" | { matrixOnly: string; onPlayWithAnyone(): void };
}) {
  const [qr, setQr] = useState("");
  const [copied, setCopied] = useState(false);
  const matrixOnly = typeof invite === "object" ? invite : null;
  useEffect(() => {
    if (matrixOnly) return;
    void QRCode.toDataURL(url, { margin: 1, width: 240 }).then(setQr, () => setQr(""));
  }, [url, matrixOnly]);
  const copy = () =>
    void navigator.clipboard.writeText(url).then(
      () => setCopied(true),
      () => setCopied(false),
    );
  return (
    <div className="mc-modal-scrim" onClick={onClose}>
      <div
        className="mc-modal v2-share"
        role="dialog"
        aria-modal="true"
        aria-label={invite ? "Invite people" : "Share"}
        data-testid="v2-share"
        data-invite={invite ? (matrixOnly ? "matrix-only" : "anyone") : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mc-modal-head">
          <h2 className="mc-modal-title">{invite ? "Invite people" : `Share ${title}`}</h2>
        </div>
        {matrixOnly ? (
          <>
            <p className="v2-muted v2-share-note">
              This room is on <b>{matrixOnly.matrixOnly}</b>. Only people with a Matrix account can join it.
            </p>
            <div className="mc-modal-actions" style={{ flexDirection: "column", alignItems: "stretch" }}>
              <button type="button" className="mc-btn mc-btn-secondary" onClick={copy} data-testid="v2-share-copy">
                {copied ? "Copied" : "Copy link for Matrix users"}
              </button>
              <button type="button" className="mc-btn mc-btn-primary" onClick={matrixOnly.onPlayWithAnyone} data-testid="v2-play-anyone">
                Play here with anyone instead
              </button>
            </div>
            <p className="v2-muted v2-small">That makes a new room anyone can join, with {title} in it.</p>
          </>
        ) : (
          <>
            {invite && <p className="v2-muted v2-share-note">Anyone with this link can play, no account needed.</p>}
            {qr && <img className="v2-qr" src={qr} alt="QR code of the link" width={240} height={240} />}
            <input className="mc-input" readOnly value={url} onFocus={(e) => e.target.select()} data-testid="v2-share-url" />
            {!invite && (
              <p className="v2-muted v2-small">
                People who open it sign in, join the room if it lets them in (public, or they are invited), and land in
                the app.
              </p>
            )}
            <div className="mc-modal-actions">
              {"share" in navigator && (
                <button
                  type="button"
                  className="mc-btn mc-btn-secondary mc-btn-inline"
                  onClick={() => void navigator.share({ title, url }).catch(() => {})}
                >
                  Share…
                </button>
              )}
              <button type="button" className="mc-btn mc-btn-primary mc-btn-inline" onClick={copy} data-testid="v2-share-copy">
                {copied ? "Copied" : invite ? "Copy" : "Copy link"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
