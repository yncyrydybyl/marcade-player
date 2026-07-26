/**
 * "My Rooms" tab — the signed-in user's rooms, with rooms that already contain a
 * widget surfaced first. Each widget can be opened (rendered through the driver).
 */
import type { RoomSummary } from "../matrix/api";
import type { DiscoveredWidget } from "../widget/discovery";

interface Props {
  rooms: RoomSummary[];
  loading: boolean;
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

export function RoomsTab({ rooms, loading, onRefresh, onOpen }: Props) {
  const withWidgets = rooms.filter((r) => r.widgets.length > 0);
  const rest = rooms.filter((r) => r.widgets.length === 0);

  return (
    <div className="mc-tab" data-testid="rooms-tab">
      <div className="mc-tab-head">
        <div>
          <h2 className="mc-tab-title">Your rooms</h2>
          <p className="mc-tab-sub">Rooms with widgets are shown first.</p>
        </div>
        <button type="button" className="mc-btn mc-btn-ghost" onClick={onRefresh} disabled={loading}>
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {loading && rooms.length === 0 && <p className="mc-muted">Loading rooms…</p>}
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
