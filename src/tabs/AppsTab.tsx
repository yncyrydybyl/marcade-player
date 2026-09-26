/**
 * "Apps" tab — the curated widget catalog. Pick an app and drop it into an
 * existing room or a freshly created one. Custom apps prompt for a URL.
 */
import { useEffect, useState } from "react";
import { CATALOG, fetchStoreCatalog, mergeCatalog, type WidgetApp } from "../apps/catalog";
import { addWidgetToRoom, createRoom, type RoomSummary, type SessionInfo } from "../matrix/api";

interface Props {
  session: SessionInfo | null;
  rooms: RoomSummary[];
  onAdded: () => void;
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
  onAdded: () => void;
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
      await addWidgetToRoom(session, targetRoom, app, app.custom ? customUrl : undefined);
      onAdded();
      onClose();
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
            {busy ? "Adding…" : "Add to room"}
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

  return (
    <div className="mc-tab" data-testid="apps-tab">
      <div className="mc-tab-head">
        <div>
          <h2 className="mc-tab-title">Apps</h2>
          <p className="mc-tab-sub">Curated collaborative widgets — pick one to drop into a room.</p>
        </div>
      </div>

      {!session && <p className="mc-muted">Sign in (Rooms tab) to add apps to your rooms.</p>}

      <div className="mc-grid">
        {apps.map((app) => (
          <button
            key={app.id}
            type="button"
            className="mc-app"
            onClick={() => session && setSelected(app)}
            disabled={!session}
            title={session ? `Add ${app.name}` : "Sign in first"}
          >
            <span className="mc-app-emoji" aria-hidden="true">
              {app.emoji}
            </span>
            <span className="mc-app-name">{app.name}</span>
            <span className="mc-app-tag">{app.tagline}</span>
            <span className="mc-app-meta">
              <span className="mc-badge">{app.category}</span>
              {app.note && <span className="mc-app-note">{app.note}</span>}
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
