/**
 * Marcade 2.0 workspace (ADR 0016, 0021, 0024): Home with the circles
 * (Just me / Shared / Store, or All), the native app page (`/a/…`, ADR 0018 amd.)
 * and the room page (`/r/…`). Runs inside the v1 session shell (ADR 0025 §2:
 * sign-in, unlock, verification and the widget view are reused as they are).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { CATALOG, fetchStoreCatalog, mergeCatalog, type WidgetApp } from "../apps/catalog";
import {
  addWidgetToRoom,
  createRoom,
  fetchRoomWidgets,
  joinVia,
  MatrixOnlyRoomError,
  myMembership,
  resolveRoom,
  roomName as fetchRoomName,
  type RoomSummary,
  type SessionInfo,
} from "../matrix/api";
import type { DiscoveredWidget } from "../widget/discovery";
import { allApps, appForUrl, matches, sharedApps, type AppTile, type Place } from "./apps";
import { routePath, serverOf, viaFromSearch, withVia, type Route } from "./routes";
import { AppGlyph, RoomPicker, ShareDialog, storeIconUrl } from "./ui";
import { createGuestRoom, GUEST_SERVER, guestErrorText } from "./guest/guest";
import { isUnkeptGuest } from "./guest/AccountChip";
import "./v2.css";

export interface V2Props {
  route: Route;
  navigate: (r: Route) => void;
  session: SessionInfo | null;
  rooms: RoomSummary[];
  roomsLoading: boolean;
  roomsProgress: { total: number; loaded: number };
  openWidget: (roomId: string, w: DiscoveredWidget) => Promise<void>;
  /**
   * A widget was installed into `roomId`: open it and refresh the room list. `invite`:
   * it was made by "Invite people", so show the invite sheet once it runs (ADR 0035 amd. 2).
   */
  onAppAdded: (roomId: string, w: DiscoveredWidget, opts?: { invite?: boolean }) => void;
  /** Sign out and show the Matrix sign-in (the B4 page's way out). */
  onSignInWithMatrix: () => void;
}

/** The shareable link for a route; `via` is the sharer's server (see withVia). */
export function linkFor(r: Route, via?: string | null): string {
  const url = window.location.origin + routePath(r);
  return "room" in r ? withVia(url, r.room, via) : url;
}

function useCatalog(): { catalog: WidgetApp[]; loading: boolean } {
  const [catalog, setCatalog] = useState<WidgetApp[]>(CATALOG);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const ac = new AbortController();
    void fetchStoreCatalog(ac.signal).then((store) => {
      setCatalog(mergeCatalog(store));
      setLoading(false);
    });
    return () => ac.abort();
  }, []);
  return { catalog, loading };
}

export function V2Workspace(props: V2Props) {
  const { catalog, loading } = useCatalog();
  const { route } = props;
  if (route.kind === "app") return <AppPage {...props} appId={route.appId} catalog={catalog} catalogLoading={loading} />;
  if (route.kind === "room" || route.kind === "widget")
    return (
      <RoomPage
        {...props}
        key={route.room}
        roomRef={route.room}
        widgetId={route.kind === "widget" ? route.widgetId : undefined}
        catalog={catalog}
      />
    );
  if (route.kind === "personal")
    return (
      <section className="v2-page">
        <p className="v2-muted">
          Personal apps in a room (<code>~{route.appId}</code>) are not built yet (ADR 0017, release V5).
        </p>
        <button type="button" className="mc-btn mc-btn-secondary mc-btn-inline" onClick={() => props.navigate({ kind: "home" })}>
          ← Home
        </button>
      </section>
    );
  return <Home {...props} catalog={catalog} />;
}

// ---------------------------------------------------------------------------
// Home
// ---------------------------------------------------------------------------

function Home({ rooms, roomsLoading, roomsProgress, navigate, openWidget, catalog }: V2Props & { catalog: WidgetApp[] }) {
  const [q, setQ] = useState("");
  const [mode, setMode] = useState<"sections" | "all">("sections");
  const [expanded, setExpanded] = useState<string | null>(null);
  const shared = useMemo(() => sharedApps(rooms, catalog), [rooms, catalog]);
  const all = useMemo(() => allApps(shared, catalog), [shared, catalog]);
  const storeOnly = useMemo(() => all.filter((t) => t.places.length === 0), [all]);
  const f = (ts: AppTile[]) => ts.filter((t) => matches(t, q));

  const openTile = (t: AppTile) => {
    if (t.places.length === 1) void openWidget(t.places[0]!.roomId, t.places[0]!.widget);
    else if (t.places.length > 1) setExpanded((e) => (e === t.key ? null : t.key));
    else if (t.app) navigate({ kind: "app", appId: t.app.id });
  };

  const tiles = (ts: AppTile[], testid: string) => (
    <div className="v2-grid" data-testid={testid}>
      {ts.map((t) => (
        <div key={t.key} className="v2-tile-wrap">
          <button type="button" className="v2-tile" onClick={() => openTile(t)} title={t.app?.tagline ?? t.key}>
            <AppGlyph name={t.name} emoji={t.app?.emoji} icon={storeIconUrl(t.app)} />
            <span className="v2-tile-name">{t.name}</span>
            <span className="v2-tile-sub">
              {t.places.length === 0
                ? (t.app?.tagline ?? "")
                : t.places.length === 1
                  ? t.places[0]!.roomName
                  : `in ${t.places.length} rooms`}
            </span>
          </button>
          {t.app && (
            <button
              type="button"
              className="v2-tile-more"
              aria-label={`About ${t.name}`}
              title="App page"
              onClick={() => navigate({ kind: "app", appId: t.app!.id })}
            >
              ⓘ
            </button>
          )}
          {expanded === t.key && <PlaceList places={t.places} onOpen={(p) => void openWidget(p.roomId, p.widget)} />}
        </div>
      ))}
      {ts.length === 0 && <p className="v2-muted">Nothing here{q ? ` matches “${q}”` : ""}.</p>}
    </div>
  );

  return (
    <section className="v2-page" data-testid="v2-home">
      <div className="v2-toolbar">
        <input
          className="mc-input v2-search"
          placeholder="Search apps and rooms"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          data-testid="v2-search"
        />
        <div className="v2-seg" role="tablist" aria-label="View">
          <button type="button" className={mode === "sections" ? "is-on" : ""} onClick={() => setMode("sections")}>
            Sections
          </button>
          <button type="button" className={mode === "all" ? "is-on" : ""} onClick={() => setMode("all")}>
            All
          </button>
        </div>
      </div>

      {mode === "all" ? (
        tiles(f(all), "v2-all")
      ) : (
        <>
          <h2 className="v2-h">
            Just me <span className="v2-muted v2-small">personal apps · only you see them</span>
          </h2>
          <p className="v2-muted v2-small v2-soon">Apps only you see, in any room, are coming next (ADR 0017).</p>

          <h2 className="v2-h">
            Shared{" "}
            <span className="v2-muted v2-small">
              in your rooms · everyone there sees them
              {roomsLoading && ` · loading rooms ${roomsProgress.loaded}/${roomsProgress.total || "…"}`}
            </span>
          </h2>
          {shared.length === 0 && !roomsLoading ? (
            <p className="v2-muted">No apps in your rooms yet. Add one from the store below.</p>
          ) : (
            tiles(f(shared), "v2-shared")
          )}

          <h2 className="v2-h">
            Store <span className="v2-muted v2-small">marcade.store</span>
          </h2>
          {tiles(f(storeOnly), "v2-store")}
        </>
      )}
    </section>
  );
}

function PlaceList({ places, onOpen }: { places: Place[]; onOpen: (p: Place) => void }) {
  return (
    <ul className="v2-places">
      {places.map((p) => (
        <li key={`${p.roomId}::${p.widget.widgetId}`}>
          <button type="button" onClick={() => onOpen(p)}>
            {p.roomName}
          </button>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// App page: /a/<appId>
// ---------------------------------------------------------------------------

function AppPage({
  appId,
  catalog,
  catalogLoading,
  rooms,
  roomsLoading,
  session,
  navigate,
  openWidget,
  onAppAdded,
}: V2Props & { appId: string; catalog: WidgetApp[]; catalogLoading: boolean }) {
  const app = catalog.find((a) => a.id === appId);
  const places = useMemo(
    () => (app ? (sharedApps(rooms, catalog).find((t) => t.key === app.id)?.places ?? []) : []),
    [app, rooms, catalog],
  );
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [err, setErr] = useState("");

  if (!app) {
    return (
      <section className="v2-page">
        <p className="v2-muted">{catalogLoading ? "Loading the store…" : `No app “${appId}” in the store.`}</p>
        <button type="button" className="mc-btn mc-btn-secondary mc-btn-inline" onClick={() => navigate({ kind: "home" })}>
          ← Home
        </button>
      </section>
    );
  }

  // ADR 0035 § 2 + amd. 2 (B1): "Invite people" makes a room anyone can join (on
  // marcade.app, by the Cabinet bot), adds the app, opens it and shows the invite sheet.
  const invitePeople = async () => {
    // A second tap can land before `busy` disables the button: two rooms.
    if (!session || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setErr("");
    try {
      const accessToken = await session.getToken();
      const roomId = await createGuestRoom(
        { homeserverUrl: session.baseUrl, userId: session.userId, accessToken },
        app.name,
      );
      await joinVia(session, roomId, [GUEST_SERVER]);
      const w = await addWidgetToRoom(session, roomId, app);
      onAppAdded(roomId, w, { invite: true });
    } catch (e) {
      setErr(guestErrorText(e));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const install = async (t: { roomId: string } | { newRoom: string }) => {
    if (!session || busyRef.current) return;
    busyRef.current = true;
    setPicking(false);
    setBusy(true);
    setErr("");
    try {
      const roomId = "roomId" in t ? t.roomId : await createRoom(session, t.newRoom);
      const w = await addWidgetToRoom(session, roomId, app);
      onAppAdded(roomId, w);
    } catch (e) {
      setErr(String((e as Error)?.message ?? e));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <section className="v2-page v2-apppage" data-testid="v2-app-page">
      <button type="button" className="v2-back" onClick={() => navigate({ kind: "home" })}>
        ← Home
      </button>
      <div className="v2-app-head">
        <AppGlyph name={app.name} emoji={app.emoji} icon={storeIconUrl(app)} size={72} />
        <div>
          <h1 className="v2-app-name">{app.name}</h1>
          <p className="v2-muted">{app.tagline}</p>
        </div>
      </div>
      <div className="v2-actions">
        <button
          type="button"
          className="mc-btn mc-btn-primary mc-btn-inline"
          disabled={busy || !session}
          onClick={() => void invitePeople()}
          data-testid="v2-invite"
          title="A room anyone with the link can join, no account needed"
        >
          {busy ? "Just a moment…" : "Invite people"}
        </button>
        <button
          type="button"
          className="mc-btn mc-btn-secondary mc-btn-inline"
          disabled={busy || !session}
          onClick={() => setPicking(true)}
          data-testid="v2-add-to-room"
        >
          Add to one of my rooms
        </button>
      </div>
      {err && <p className="mc-modal-err">{err}</p>}
      {places.length > 0 && (
        <>
          <h2 className="v2-h">In your rooms</h2>
          <PlaceList places={places} onOpen={(p) => void openWidget(p.roomId, p.widget)} />
        </>
      )}
      <dl className="v2-facts">
        {app.category && (
          <>
            <dt>Category</dt>
            <dd>{app.category}</dd>
          </>
        )}
        {app.license && (
          <>
            <dt>License</dt>
            <dd>{app.license}</dd>
          </>
        )}
        {app.note && (
          <>
            <dt>Note</dt>
            <dd>{app.note}</dd>
          </>
        )}
        <dt>Store page</dt>
        <dd>
          <a href={`https://marcade.store/${encodeURIComponent(app.id)}/`} target="_blank" rel="noreferrer">
            marcade.store/{app.id}
          </a>
        </dd>
      </dl>
      {picking && (
        <RoomPicker rooms={rooms} loading={roomsLoading} title={app.name} onPick={(t) => void install(t)} onClose={() => setPicking(false)} />
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Room page: /r/<room> and /r/<room>/<widgetId>
// ---------------------------------------------------------------------------

type RoomState =
  | { s: "loading" }
  | { s: "error"; msg: string }
  | { s: "outside"; roomId: string; via: string[]; invited: boolean }
  | { s: "matrix-only" }
  | { s: "member"; roomId: string; name: string; widgets: DiscoveredWidget[] };

function RoomPage({
  roomRef,
  widgetId,
  catalog,
  session,
  navigate,
  openWidget,
  onAppAdded,
  onSignInWithMatrix,
}: V2Props & { roomRef: string; widgetId?: string; catalog: WidgetApp[] }) {
  const [st, setSt] = useState<RoomState>({ s: "loading" });
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const [sharing, setSharing] = useState<null | { url: string; title: string }>(null);
  const autoOpened = useRef(false);
  const autoJoined = useRef(false);
  const fail = (e: unknown) =>
    setSt(e instanceof MatrixOnlyRoomError ? { s: "matrix-only" } : { s: "error", msg: String((e as Error)?.message ?? e) });

  // Bumped per load: a load that a newer one (another route) replaced must not act.
  // Leaving an app mounts this page while the route still names the app; without
  // this the stale load reopened the app the user had just left.
  const loadSeq = useRef(0);
  const load = async (s: SessionInfo, seq = ++loadSeq.current) => {
    const live = () => seq === loadSeq.current;
    const { roomId, via } = await resolveRoom(s, roomRef, viaFromSearch(window.location.search));
    const m = await myMembership(s, roomId);
    if (!live()) return;
    if (m !== "join") {
      // Someone who just tapped "Play" on an invite link must not get a second button
      // (ADR 0035 amd. 2, A1 → A3): join straight away.
      if (isUnkeptGuest(s.userId) && !autoJoined.current) {
        autoJoined.current = true;
        await joinVia(s, roomId, via);
        return load(s, seq);
      }
      return setSt({ s: "outside", roomId, via, invited: m === "invite" });
    }
    const [widgets, name] = await Promise.all([fetchRoomWidgets(s, roomId), fetchRoomName(s, roomId)]);
    if (!live()) return;
    setSt({ s: "member", roomId, name, widgets });
    if (widgetId && !autoOpened.current) {
      autoOpened.current = true;
      const w = widgets.find((x) => x.widgetId === widgetId);
      if (w) await openWidget(roomId, w);
      else setSt({ s: "error", msg: `This room has no app “${widgetId}” (any more).` });
    }
  };

  useEffect(() => {
    if (!session) return;
    const seq = ++loadSeq.current;
    load(session, seq).catch((e) => seq === loadSeq.current && fail(e));
    return () => {
      // Unmount or a new route: whatever this load still has in flight is stale.
      if (loadSeq.current === seq) loadSeq.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, roomRef, widgetId]);

  const join = async () => {
    if (!session || st.s !== "outside") return;
    setBusy(true);
    try {
      await joinVia(session, st.roomId, st.via);
      await load(session);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const add = async (app: WidgetApp) => {
    if (!session || st.s !== "member") return;
    setBusy(true);
    try {
      const w = await addWidgetToRoom(session, st.roomId, app);
      setAdding(false);
      onAppAdded(st.roomId, w);
      setSt({ ...st, widgets: [...st.widgets, w] });
    } catch (e) {
      setSt({ s: "error", msg: String((e as Error)?.message ?? e) });
    } finally {
      setBusy(false);
    }
  };

  const store = catalog.filter((a) => !a.custom && matches({ key: a.id, name: a.name, app: a, places: [], inStore: true }, q));

  return (
    <section className="v2-page" data-testid="v2-room-page">
      <button type="button" className="v2-back" onClick={() => navigate({ kind: "home" })}>
        ← Home
      </button>
      {st.s === "loading" && <p className="v2-muted">Opening {roomRef}…</p>}
      {st.s === "error" && <p className="mc-modal-err">{st.msg}</p>}
      {st.s === "matrix-only" && (
        <div className="mc-card v2-join" data-testid="v2-matrix-only">
          <div className="v2-guest-avatar" aria-hidden="true">
            🎲
          </div>
          <h1 className="v2-app-name">This room is for Matrix users</h1>
          <p className="v2-muted">
            Ask whoever sent you the link to invite you with “Invite people”, or sign in with a Matrix account.
          </p>
          <div className="v2-actions">
            <button type="button" className="mc-btn mc-btn-secondary mc-btn-inline" onClick={onSignInWithMatrix}>
              Sign in with Matrix
            </button>
            <button type="button" className="mc-btn mc-btn-secondary mc-btn-inline" onClick={() => navigate({ kind: "home" })}>
              Play something else
            </button>
          </div>
        </div>
      )}
      {st.s === "outside" && (
        <div className="mc-card v2-join" data-testid="v2-join">
          <h1 className="v2-app-name">{widgetId ? "Join to use this app" : "Join this room"}</h1>
          <p className="v2-muted">
            <code>{roomRef}</code>
            {st.invited ? " — you are invited." : ""}
          </p>
          <button type="button" className="mc-btn mc-btn-primary mc-btn-inline" disabled={busy} onClick={() => void join()} data-testid="v2-join-btn">
            {busy ? "Joining…" : widgetId ? "Join and open" : "Join"}
          </button>
        </div>
      )}
      {st.s === "member" && (
        <>
          <div className="v2-room-head">
            <h1 className="v2-app-name">{st.name}</h1>
            <button
              type="button"
              className="mc-btn mc-btn-secondary mc-btn-inline"
              onClick={() => setSharing({ url: linkFor({ kind: "room", room: roomRef }, session && serverOf(session.userId)), title: st.name })}
            >
              Share room
            </button>
          </div>
          <div className="v2-grid">
            {st.widgets.map((w) => {
              const app = appForUrl(w.rawUrl, catalog);
              const name = app?.name ?? w.name ?? "App";
              return (
                <div key={w.widgetId} className="v2-tile-wrap">
                  <button type="button" className="v2-tile" onClick={() => void openWidget(st.roomId, w)}>
                    <AppGlyph name={name} emoji={app?.emoji} icon={storeIconUrl(app)} />
                    <span className="v2-tile-name">{name}</span>
                    <span className="v2-tile-sub">Open</span>
                  </button>
                  <button
                    type="button"
                    className="v2-tile-more"
                    aria-label={`Share ${name}`}
                    title="Share a link that opens this app"
                    onClick={() => setSharing({ url: linkFor({ kind: "widget", room: roomRef, widgetId: w.widgetId }, session && serverOf(session.userId)), title: name })}
                  >
                    ↗
                  </button>
                </div>
              );
            })}
            <button type="button" className="v2-tile v2-tile-add" onClick={() => setAdding((a) => !a)} data-testid="v2-room-add">
              <span className="v2-tile-name">＋ Add app</span>
            </button>
          </div>
          {adding && (
            <div className="mc-card v2-addpanel">
              <input className="mc-input" placeholder="Search the store" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
              <div className="v2-grid">
                {store.map((a) => (
                  <button key={a.id} type="button" className="v2-tile" disabled={busy} onClick={() => void add(a)} title={a.tagline}>
                    <AppGlyph name={a.name} emoji={a.emoji} icon={storeIconUrl(a)} />
                    <span className="v2-tile-name">{a.name}</span>
                    <span className="v2-tile-sub">{a.tagline}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}
      {sharing && <ShareDialog url={sharing.url} title={sharing.title} onClose={() => setSharing(null)} />}
    </section>
  );
}
