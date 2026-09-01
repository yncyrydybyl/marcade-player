/**
 * "My Rooms" tab — the signed-in user's rooms, with rooms that already contain a
 * widget surfaced first. Each widget can be opened (rendered through the driver).
 *
 * Large accounts (thousands of rooms): the list is searchable and rendered with
 * a cap ("Show more") so the DOM stays small, and the initial scan shows an
 * honest waiting state (elapsed time + what the server is doing).
 */
import { memo, useEffect, useMemo, useState } from "react";
import type { RoomSummary } from "../matrix/api";
import type { DiscoveredWidget } from "../widget/discovery";

interface Props {
  rooms: RoomSummary[];
  loading: boolean;
  /** Total joined rooms (known before they finish loading). */
  total?: number;
  /** How many rooms have loaded so far. */
  loaded?: number;
  onRefresh: () => void;
  onOpen: (roomId: string, widget: DiscoveredWidget) => void;
}

/** How many "other rooms" render initially; "Show more" adds another page. */
const PAGE = 100;

function monogram(name: string): string {
  return (name.trim()[0] ?? "?").toUpperCase();
}

const RoomRow = memo(function RoomRow({
  room,
  onOpen,
}: {
  room: RoomSummary;
  onOpen: Props["onOpen"];
}) {
  return (
    <li className="mc-room">
      <span className="mc-room-avatar" aria-hidden="true">
        {monogram(room.name)}
      </span>
      <div className="mc-room-main">
        <div className="mc-room-name">{room.name}</div>
        {room.widgets.length > 0 ? (
          <div className="mc-chips">
            {room.widgets.map((w) => (
              <button
                key={w.widgetId}
                type="button"
                className="mc-chip"
                onClick={() => onOpen(room.id, w)}
                title={`Open ${w.name ?? w.widgetId}`}
              >
                🧩 {w.name ?? w.widgetId} ↗
              </button>
            ))}
          </div>
        ) : (
          <div className="mc-room-sub">No widgets yet</div>
        )}
      </div>
    </li>
  );
});

/** Elapsed-seconds ticker while the scan runs, so waiting feels accounted for. */
function useElapsed(active: boolean): number {
  const [sec, setSec] = useState(0);
  useEffect(() => {
    if (!active) {
      setSec(0);
      return;
    }
    const t = setInterval(() => setSec((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [active]);
  return sec;
}

export function RoomsTab({ rooms, loading, total = 0, loaded = 0, onRefresh, onOpen }: Props) {
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const elapsed = useElapsed(loading);

  // Filter + split, memoized — this runs over thousands of rooms.
  const { withWidgets, rest } = useMemo(() => {
    const q = query.trim().toLowerCase();
    const match = (r: RoomSummary) =>
      !q || r.name.toLowerCase().includes(q) || r.id.toLowerCase().includes(q);
    const withWidgets: RoomSummary[] = [];
    const rest: RoomSummary[] = [];
    for (const r of rooms) {
      if (!match(r)) continue;
      (r.widgets.length > 0 ? withWidgets : rest).push(r);
    }
    return { withWidgets, rest };
  }, [rooms, query]);

  const shownRest = rest.slice(0, limit);

  // Subtitle doubles as a live status: the total is known up front (from
  // /joined_rooms), so we can show the count immediately and a "X of N" progress
  // while the per-room details stream in.
  const subtitle =
    loading && total > 0
      ? `Scanning ${total.toLocaleString()} rooms… ${loaded > 0 ? `${loaded.toLocaleString()} loaded · ` : ""}${elapsed}s`
      : total > 0
        ? `${total.toLocaleString()} room${total === 1 ? "" : "s"} · rooms with widgets first`
        : "Rooms with widgets are shown first.";

  return (
    <div className="mc-tab" data-testid="rooms-tab">
      <div className="mc-tab-head">
        <div>
          <h2 className="mc-tab-title">Your rooms</h2>
          <p className="mc-tab-sub" data-testid="rooms-status">
            {subtitle}
          </p>
        </div>
        <button type="button" className="mc-btn mc-btn-ghost" onClick={onRefresh} disabled={loading}>
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {rooms.length > 0 && (
        <input
          className="mc-input mc-room-search"
          type="search"
          placeholder={`Search ${rooms.length.toLocaleString()} rooms…`}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setLimit(PAGE);
          }}
          data-testid="rooms-search"
        />
      )}

      {loading && rooms.length === 0 && (
        <div className="mc-waiting" data-testid="rooms-loading">
          <span className="mc-spinner" aria-hidden="true" />
          <div>
            <div className="mc-opening-title">
              {total > 0
                ? `Scanning ${total.toLocaleString()} rooms — ${elapsed}s`
                : "Contacting your homeserver…"}
            </div>
            <div className="mc-opening-phase">
              The server is computing a snapshot of every joined room. Large accounts can
              take a minute or two — Apps and deep-links work meanwhile.
            </div>
          </div>
        </div>
      )}
      {!loading && rooms.length === 0 && (
        <p className="mc-muted">No rooms yet. Add a widget from the Apps tab to create one.</p>
      )}
      {!loading && rooms.length > 0 && withWidgets.length === 0 && rest.length === 0 && (
        <p className="mc-muted">No rooms match “{query}”.</p>
      )}

      {withWidgets.length > 0 && (
        <>
          <h3 className="mc-group">With widgets</h3>
          <ul className="mc-list">
            {withWidgets.map((r) => (
              <RoomRow key={r.id} room={r} onOpen={onOpen} />
            ))}
          </ul>
        </>
      )}

      {shownRest.length > 0 && (
        <>
          <h3 className="mc-group">Other rooms</h3>
          <ul className="mc-list">
            {shownRest.map((r) => (
              <RoomRow key={r.id} room={r} onOpen={onOpen} />
            ))}
          </ul>
          {rest.length > limit && (
            <button
              type="button"
              className="mc-btn mc-btn-ghost mc-showmore"
              onClick={() => setLimit((l) => l + 2 * PAGE)}
              data-testid="rooms-more"
            >
              Show more ({(rest.length - limit).toLocaleString()} remaining)
            </button>
          )}
        </>
      )}
    </div>
  );
}
