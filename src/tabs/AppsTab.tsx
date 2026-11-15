/**
 * "Apps" tab — the curated widget catalog. Pick an app and drop it into an
 * existing room or a freshly created one. Custom apps prompt for a URL.
 *
 * Adding is not the end of the errand: the app the user just installed is handed
 * back to the host (room id + the widget that was written), which opens it. The
 * dialog closing on its own would leave the user staring at the catalog with no
 * sign that anything happened.
 */
import { useEffect, useMemo, useState } from "react";
import { CATALOG, fetchStoreCatalog, mergeCatalog, type WidgetApp } from "../apps/catalog";
import { addWidgetToRoom, createRoom, type RoomSummary, type SessionInfo } from "../matrix/api";
import type { DiscoveredWidget } from "../widget/discovery";
import { hueOf } from "../ui/WidgetIcon";

interface Props {
  session: SessionInfo | null;
  rooms: RoomSummary[];
  /** The widget was written to `roomId` — open it and refresh the room list. */
  onAdded: (roomId: string, widget: DiscoveredWidget) => void;
}

function AddDialog({
  app,
  session,
  rooms,
  onClose,
  onAdded,
}: {
  app: WidgetApp;
  session: SessionInfo;
  rooms: RoomSummary[];
  onClose: () => void;
  onAdded: Props["onAdded"];
}) {
  const [target, setTarget] = useState<"existing" | "new">(rooms.length ? "existing" : "new");
  const [roomId, setRoomId] = useState(rooms[0]?.id ?? "");
  const [newName, setNewName] = useState(app.name);
  const [customUrl, setCustomUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const targetRoom = target === "new" ? await createRoom(session, newName || app.name) : roomId;
      const widget = await addWidgetToRoom(session, targetRoom, app, app.custom ? customUrl : undefined);
      // Close FIRST: opening the widget puts a full-screen loading state on the
      // page, and it must not come up behind this modal's scrim.
      onClose();
      onAdded(targetRoom, widget);
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
      setBusy(false);
    }
  };

  const canSubmit =
    !busy &&
    (target === "new" ? true : Boolean(roomId)) &&
    (!app.custom || /^https?:\/\//.test(customUrl));

  return (
    <div className="mc-modal-scrim" onClick={onClose}>
      <div className="mc-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="mc-modal-head">
          <span className="mc-app-emoji" aria-hidden="true">
            {app.emoji}
          </span>
          <div>
            <h3 className="mc-modal-title">Add {app.name}</h3>
            <p className="mc-tab-sub">{app.tagline}</p>
          </div>
        </div>

        {app.custom && (
          <label className="mc-field">
            <span>Widget URL</span>
            <input
              className="mc-input"
              placeholder="https://…"
              value={customUrl}
              onChange={(e) => setCustomUrl(e.target.value)}
            />
          </label>
        )}

        <div className="mc-seg">
          <button
            type="button"
            className={`mc-seg-btn ${target === "existing" ? "is-on" : ""}`}
            onClick={() => setTarget("existing")}
            disabled={rooms.length === 0}
            title={rooms.length === 0 ? "Open the Rooms tab once to load your room list" : undefined}
          >
            Existing room
          </button>
          <button
            type="button"
            className={`mc-seg-btn ${target === "new" ? "is-on" : ""}`}
            onClick={() => setTarget("new")}
          >
            New room
          </button>
        </div>

        {target === "existing" ? (
          <label className="mc-field">
            <span>Room</span>
            <select className="mc-input" value={roomId} onChange={(e) => setRoomId(e.target.value)}>
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label className="mc-field">
            <span>New room name</span>
            <input className="mc-input" value={newName} onChange={(e) => setNewName(e.target.value)} />
          </label>
        )}

        {error && <p className="mc-modal-err">{error}</p>}

        <div className="mc-modal-actions">
          <button type="button" className="mc-btn mc-btn-ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className="mc-btn mc-btn-primary mc-btn-inline"
            onClick={submit}
            disabled={!canSubmit}
          >
            {busy ? "Adding…" : "Add and open"}
          </button>
        </div>
      </div>
    </div>
  );
}

// The store catalog rarely changes: fetch it once per page load, not on every
// tab visit (the component unmounts on tab switch, so an effect-local fetch
// would re-download each time).
let catalogOnce: Promise<WidgetApp[]> | null = null;
const loadCatalogOnce = () => (catalogOnce ??= fetchStoreCatalog());

export function AppsTab({ session, rooms, onAdded }: Props) {
  const [selected, setSelected] = useState<WidgetApp | null>(null);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  // Start from the static curated list, then fold in the live marcade.store
  // catalog (Phase 3). On fetch failure the static list stands.
  const [apps, setApps] = useState<WidgetApp[]>(CATALOG);
  useEffect(() => {
    let mounted = true;
    loadCatalogOnce()
      .then((store) => {
        if (mounted) setApps(mergeCatalog(store));
      })
      .catch(() => {
        /* static CATALOG stands */
      });
    return () => {
      mounted = false;
    };
  }, []);

  const categories = useMemo(() => {
    const set = new Map<string, number>();
    for (const a of apps) set.set(a.category, (set.get(a.category) ?? 0) + 1);
    return [...set.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [apps]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return apps.filter(
      (a) =>
        (!category || a.category === category) &&
        (!q || a.name.toLowerCase().includes(q) || a.tagline.toLowerCase().includes(q)),
    );
  }, [apps, query, category]);

  return (
    <div className="mc-tab" data-testid="apps-tab">
      <div className="mc-tab-head">
        <div>
          <h2 className="mc-tab-title">Apps</h2>
          <p className="mc-tab-sub">
            {apps.length} collaborative widgets — pick one to drop into a room.
          </p>
        </div>
      </div>

      {!session && <p className="mc-muted">Sign in (Rooms tab) to add apps to your rooms.</p>}

      <div className="mc-apps-toolbar">
        <input
          className="mc-input mc-apps-search"
          type="search"
          placeholder="Search apps…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          data-testid="apps-search"
        />
        <div className="mc-catchips" role="tablist" aria-label="Category">
          <button
            type="button"
            className={`mc-catchip ${category === null ? "is-on" : ""}`}
            onClick={() => setCategory(null)}
            data-testid="apps-cat-all"
          >
            All
          </button>
          {categories.map(([c, n]) => (
            <button
              key={c}
              type="button"
              className={`mc-catchip ${category === c ? "is-on" : ""}`}
              onClick={() => setCategory(category === c ? null : c)}
            >
              {c} <span className="mc-catchip-n">{n}</span>
            </button>
          ))}
        </div>
      </div>

      {shown.length === 0 && <p className="mc-muted">No apps match “{query}”.</p>}

      <div className="mc-grid">
        {shown.map((app) => (
          <button
            key={app.id}
            type="button"
            className="mc-appcard"
            data-testid="app-card"
            onClick={() => session && setSelected(app)}
            disabled={!session}
            title={session ? `Add ${app.name}` : "Sign in first"}
          >
            <span
              className={`mc-appcard-emoji ${app.emoji === "🧩" ? "mc-appcard-mono" : ""}`}
              style={app.emoji === "🧩" ? { background: `hsl(${hueOf(app.name)} 55% 45%)` } : undefined}
              aria-hidden="true"
            >
              {app.emoji === "🧩" ? app.name.trim()[0]?.toUpperCase() : app.emoji}
            </span>
            <span className="mc-appcard-text">
              <span className="mc-appcard-name">{app.name}</span>
              <span className="mc-appcard-tag">{app.tagline}</span>
              <span className="mc-app-meta">
                <span className="mc-badge">{app.category}</span>
                {app.custom && <span className="mc-badge mc-badge-muted">Your URL</span>}
                {app.note && (
                  <span className="mc-appcard-note" title={app.note}>
                    {/community/i.test(app.note) ? "Community" : "Note"}
                  </span>
                )}
              </span>
            </span>
          </button>
        ))}
      </div>

      {selected && session && (
        <AddDialog
          app={selected}
          session={session}
          rooms={rooms}
          onClose={() => setSelected(null)}
          onAdded={onAdded}
        />
      )}
    </div>
  );
}
