/**
 * "My Rooms" tab — the signed-in user's rooms, with rooms that already contain a
 * widget surfaced first. Each widget can be opened (rendered through the driver).
 *
 * Large accounts (thousands of rooms): the list is searchable, sortable (choice
 * persisted locally) and paginated ("Show more" appends a page; the DOM stays
 * small), and the initial scan shows an honest waiting state (elapsed time +
 * what the server is doing).
 */
import { memo, useEffect, useMemo, useState } from "react";
import type { RoomSummary } from "../matrix/api";
import type { DiscoveredWidget } from "../widget/discovery";
import { mxcToAuthedThumbnailUrl, widgetHost, widgetIconSources } from "../widget/icon";
import { WidgetIcon } from "../ui/WidgetIcon";
import { useAuthedMedia } from "../ui/MediaImage";
import { catalogAppForWidget } from "../apps/catalog";
import { roomLinks } from "./roomLinks";

interface Props {
  rooms: RoomSummary[];
  loading: boolean;
  /** Total joined rooms (known before they finish loading). */
  total?: number;
  /** How many rooms have loaded so far. */
  loaded?: number;
  /** Client API base URL of the session's homeserver (for mxc thumbnails). */
  homeserver: string;
  /** Session token getter for authenticated media (avatars, widget icons). */
  getToken?: () => Promise<string>;
  onRefresh: () => void;
  onOpen: (roomId: string, widget: DiscoveredWidget) => void;
}

/** How many rooms render initially; each "Show more" appends another page. */
const PAGE = 50;

/** Sort options for the list; the user's choice is persisted locally. */
type RoomsSort = "name" | "widgets";
const SORT_KEY = "marcade.rooms.sort.v1";

function loadSortPref(): RoomsSort {
  try {
    return localStorage.getItem(SORT_KEY) === "widgets" ? "widgets" : "name";
  } catch {
    return "name";
  }
}

function saveSortPref(sort: RoomsSort): void {
  try {
    localStorage.setItem(SORT_KEY, sort);
  } catch {
    /* not persisted — still applied for this session */
  }
}

function monogram(name: string): string {
  return (name.trim().replace(/^[#!@]/, "")[0] ?? "?").toUpperCase();
}

/** Room avatar: authenticated mxc thumbnail, else a monogram tile. */
function RoomAvatar({ room, homeserver, getToken }: { room: RoomSummary; homeserver: string; getToken?: () => Promise<string> }) {
  const src = room.avatarUrl ? mxcToAuthedThumbnailUrl(room.avatarUrl, homeserver, 96) : null;
  const img = useAuthedMedia(src, getToken);
  if (typeof img === "string" && img !== "error") {
    return <img className="mc-room-avatar mc-room-avatar-img" src={img} alt="" aria-hidden="true" />;
  }
  return (
    <span className="mc-room-avatar" aria-hidden="true">
      {monogram(room.name)}
    </span>
  );
}

const WidgetTile = memo(function WidgetTile({
  roomId,
  widget,
  homeserver,
  getToken,
  onOpen,
}: {
  roomId: string;
  widget: DiscoveredWidget;
  homeserver: string;
  getToken?: () => Promise<string>;
  onOpen: Props["onOpen"];
}) {
  const app = catalogAppForWidget(widget);
  const name = widget.name ?? app?.name ?? widget.widgetId;
  const sub = app && app.name !== name ? app.name : widgetHost(widget.rawUrl);
  return (
    <button
      type="button"
      className="mc-wtile"
      data-testid="widget-tile"
      onClick={() => onOpen(roomId, widget)}
      title={`Open ${name}`}
    >
      <WidgetIcon
        sources={widgetIconSources(widget, homeserver)}
        authedSrc={widget.avatarUrl ? mxcToAuthedThumbnailUrl(widget.avatarUrl, homeserver, 96) : null}
        getToken={getToken}
        emoji={app?.emoji}
        label={name}
        size={40}
      />
      <span className="mc-wtile-text">
        <span className="mc-wtile-name">{name}</span>
        {sub && <span className="mc-wtile-sub">{sub}</span>}
      </span>
      <span className="mc-wtile-open" aria-hidden="true">
        Open ↗
      </span>
    </button>
  );
});

const RoomRow = memo(function RoomRow({
  room,
  homeserver,
  getToken,
  onOpen,
}: {
  room: RoomSummary;
  homeserver: string;
  getToken?: () => Promise<string>;
  onOpen: Props["onOpen"];
}) {
  const links = roomLinks(room.id);
  const n = room.widgets.length;
  return (
    <li className="mc-room" data-testid="room-row">
      <div className="mc-room-head">
        <RoomAvatar room={room} homeserver={homeserver} getToken={getToken} />
        <div className="mc-room-main">
          <div className="mc-room-name" title={room.name}>
            {room.name}
          </div>
          <div className="mc-room-sub">
            {n === 0 ? "No widgets yet" : `${n} widget${n === 1 ? "" : "s"}`}
            {links && (
              <>
                {" · "}
                <a
                  className="mc-room-link"
                  href={links.matrixTo}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Open this room on matrix.to (choose a web or desktop client)"
                  data-testid="room-link-matrixto"
                >
                  matrix.to ↗
                </a>
                {" · "}
                <a
                  className="mc-room-link"
                  href={links.matrixUri}
                  title="Open this room in your installed Matrix app"
                  data-testid="room-link-matrix"
                >
                  Open in app
                </a>
              </>
            )}
          </div>
        </div>
      </div>
      {n > 0 && (
        <div className="mc-wtiles">
          {room.widgets.map((w) => (
            <WidgetTile key={w.widgetId} roomId={room.id} widget={w} homeserver={homeserver} getToken={getToken} onOpen={onOpen} />
          ))}
        </div>
      )}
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

export function RoomsTab({ rooms, loading, total = 0, loaded = 0, homeserver, getToken, onRefresh, onOpen }: Props) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<RoomsSort>(() => loadSortPref());
  const [limit, setLimit] = useState(PAGE);
  const elapsed = useElapsed(loading);

  // Filter + sort + split, memoized — this runs over thousands of rooms. The
  // widgets-first grouping stays regardless of sort; the chosen sort orders
  // WITHIN each group ("widgets" only meaningfully reorders the first group —
  // everything in "rest" has zero — so it tie-breaks by name).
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
    const byName = (a: RoomSummary, b: RoomSummary) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    const cmp =
      sort === "widgets"
        ? (a: RoomSummary, b: RoomSummary) => b.widgets.length - a.widgets.length || byName(a, b)
        : byName;
    withWidgets.sort(cmp);
    rest.sort(cmp);
    return { withWidgets, rest };
  }, [rooms, query, sort]);

  // One page budget across both groups: widget rooms fill it first, the rest
  // gets what remains. "Show more" appends (never page numbers).
  const matchTotal = withWidgets.length + rest.length;
  const shownWith = withWidgets.slice(0, limit);
  const shownRest = rest.slice(0, Math.max(0, limit - shownWith.length));
  const shownCount = shownWith.length + shownRest.length;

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
        <div className="mc-rooms-toolbar">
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
          <select
            className="mc-input mc-rooms-sort"
            aria-label="Sort rooms"
            value={sort}
            onChange={(e) => {
              const s = e.target.value === "widgets" ? "widgets" : "name";
              setSort(s);
              saveSortPref(s);
              setLimit(PAGE);
            }}
            data-testid="rooms-sort"
          >
            <option value="name">Name A–Z</option>
            <option value="widgets">Most widgets</option>
          </select>
        </div>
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
      {!loading && rooms.length > 0 && matchTotal === 0 && (
        <p className="mc-muted">No rooms match “{query}”.</p>
      )}

      {shownWith.length > 0 && (
        <>
          <h3 className="mc-group">With widgets</h3>
          <ul className="mc-list">
            {shownWith.map((r) => (
              <RoomRow key={r.id} room={r} homeserver={homeserver} getToken={getToken} onOpen={onOpen} />
            ))}
          </ul>
        </>
      )}

      {shownRest.length > 0 && (
        <>
          <h3 className="mc-group">Other rooms</h3>
          <ul className="mc-list">
            {shownRest.map((r) => (
              <RoomRow key={r.id} room={r} homeserver={homeserver} getToken={getToken} onOpen={onOpen} />
            ))}
          </ul>
        </>
      )}

      {matchTotal > 0 && (
        <p className="mc-rooms-count" data-testid="rooms-count">
          {shownCount.toLocaleString()} of {matchTotal.toLocaleString()} rooms
        </p>
      )}
      {shownCount < matchTotal && (
        <button
          type="button"
          className="mc-btn mc-btn-ghost mc-showmore"
          onClick={() => setLimit((l) => l + PAGE)}
          data-testid="rooms-more"
        >
          Show more ({(matchTotal - shownCount).toLocaleString()} remaining)
        </button>
      )}
    </div>
  );
}
