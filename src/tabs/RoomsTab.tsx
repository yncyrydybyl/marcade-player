/**
 * "My Rooms" tab — the signed-in user's rooms, with rooms that already contain a
 * widget surfaced first. Each widget can be opened (rendered through the driver).
 */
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

function monogram(name: string): string {
  return (name.trim()[0] ?? "?").toUpperCase();
}

function RoomRow({ room, onOpen }: { room: RoomSummary; onOpen: Props["onOpen"] }) {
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
}

export function RoomsTab({ rooms, loading, total = 0, loaded = 0, onRefresh, onOpen }: Props) {
  const withWidgets = rooms.filter((r) => r.widgets.length > 0);
  const rest = rooms.filter((r) => r.widgets.length === 0);

  // Subtitle doubles as a live status: the total is known up front (from
  // /joined_rooms), so we can show the count immediately and a "X of N" progress
  // while the per-room details stream in.
  const subtitle =
    loading && total > 0
      ? `Loading ${loaded.toLocaleString()} of ${total.toLocaleString()} rooms…`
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

      {loading && rooms.length === 0 && (
        <p className="mc-muted" data-testid="rooms-loading">
          {total > 0 ? `Found ${total.toLocaleString()} rooms — loading…` : "Loading rooms…"}
        </p>
      )}
      {!loading && rooms.length === 0 && (
        <p className="mc-muted">No rooms yet. Add a widget from the Apps tab to create one.</p>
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

      {rest.length > 0 && (
        <>
          <h3 className="mc-group">Other rooms</h3>
          <ul className="mc-list">
            {rest.map((r) => (
              <RoomRow key={r.id} room={r} onOpen={onOpen} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
