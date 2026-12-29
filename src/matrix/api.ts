/**
 * Thin Matrix Client-Server API helpers over raw HTTP.
 *
 * The trimmed rust-sdk FFI exposes room listing (`client.rooms()`) but not
 * state-event writes, so adding a widget (an `im.vector.modular.widgets` state
 * event) and creating rooms go through the CS API directly, authenticated with
 * the session access token. Reads (a room's widgets) use the same path.
 */

import { WIDGET_STATE_TYPES, parseRoomWidgets, type DiscoveredWidget } from "../widget/discovery";
import type { WidgetApp } from "../apps/catalog";

export interface SessionInfo {
  baseUrl: string;
  userId: string;
  deviceId: string;
  /**
   * Returns a CURRENT access token. MAS/OAuth tokens are short-lived and the SDK
   * rotates them in its sync loop; a cached snapshot goes stale within minutes
   * (401 M_UNKNOWN_TOKEN "Token is not active"). So every CS-API call reads the
   * live token off `client.session()` instead of holding one.
   */
  getToken: () => Promise<string>;
  /**
   * Force the SDK to refresh the access token, then resolve once it has (or
   * failed). These CS-API calls talk to the homeserver directly, bypassing the
   * SDK, so the SDK's automatic on-401 refresh never sees them — a token that
   * expired since the last sync (or was restored already-stale before the first
   * sync) would otherwise 401 forever. We nudge the SDK with one authenticated
   * request: it hits M_UNKNOWN_TOKEN, refreshes via the refresh token, retries,
   * and updates `client.session()` — after which `getToken` returns the new one.
   */
  refresh: () => Promise<void>;
}

/** Pull the bits we need for CS-API calls out of the authenticated FFI client. */
export async function getSessionInfo(client: any, baseUrl: string): Promise<SessionInfo> {
  return {
    baseUrl,
    userId: client.userId(),
    deviceId: client.deviceId(),
    getToken: async () => (await client.session()).accessToken as string,
    refresh: async () => {
      // `fetchMediaPreviewConfig` is a cheap, read-only, AUTHENTICATED account-data
      // GET that always hits the server (no local cache), so a stale token makes it
      // 401 → the SDK's SendRequest future refreshes and retries. We only want that
      // side effect; the config value and any residual error are irrelevant here.
      try {
        await client.fetchMediaPreviewConfig();
      } catch {
        /* the point is the refresh the request triggers, not its result */
      }
    },
  };
}

export interface RoomSummary {
  id: string;
  name: string;
  avatarUrl?: string;
  widgets: DiscoveredWidget[];
}

/**
 * Thrown when the session is definitively dead (401 even after a forced token
 * refresh). Carries a `code` so callers branch on the TYPE, never on message
 * text — server response bodies get interpolated into other error messages, so
 * a substring match would let a hostile homeserver response force a logout.
 */
export class AuthExpiredError extends Error {
  readonly code = "auth-expired" as const;
  constructor() {
    super("Your session has expired — please sign in again.");
    this.name = "AuthExpiredError";
  }
}

/** Type guard robust across bundling/realm boundaries (checks the code field). */
export function isAuthExpiredError(e: unknown): boolean {
  return (e as { code?: string })?.code === "auth-expired";
}

async function csFetch(s: SessionInfo, path: string, init?: RequestInit): Promise<Response> {
  const once = async () => {
    const token = await s.getToken();
    return fetch(`${s.baseUrl}/_matrix/client/v3${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
    });
  };
  let res = await once();
  // A rotated/expired MAS token surfaces as 401 M_UNKNOWN_TOKEN. Actively force
  // the SDK to refresh (the sync loop may not have run yet — e.g. createRoom on a
  // just-restored session fires before the first sync), then re-read the live
  // token and retry once. A SECOND 401 means the refresh token itself is dead —
  // say so clearly instead of silently returning empty data.
  if (res.status === 401) {
    await s.refresh();
    res = await once();
    if (res.status === 401) {
      throw new AuthExpiredError();
    }
    return res;
  }
  // Rate limit: honor Retry-After once (capped), then retry — otherwise batch
  // scans mislabel throttled rooms as empty.
  if (res.status === 429) {
    const retryAfter = Number(res.headers.get("Retry-After")) || 1;
    await new Promise((r) => setTimeout(r, Math.min(retryAfter, 5) * 1000));
    return once();
  }
  return res;
}

interface StateEvent {
  type: string;
  state_key: string;
  content: Record<string, unknown>;
  /** Present on events from `/state` and `/sync`; orders heroes when no summary exists. */
  origin_server_ts?: number;
}

/** The `summary` block of a `/sync` room (spec: RoomSummary). */
export interface SyncRoomSummary {
  "m.heroes"?: string[];
  "m.joined_member_count"?: number;
  "m.invited_member_count"?: number;
}

/** Fetch a room's full state (all state events), or [] on error. */
async function fetchRoomState(
  s: SessionInfo,
  roomId: string,
  signal?: AbortSignal,
): Promise<StateEvent[]> {
  const res = await csFetch(s, `/rooms/${encodeURIComponent(roomId)}/state`, { signal });
  if (!res.ok) return [];
  return (await res.json()) as StateEvent[];
}

/**
 * The room's CURRENT state events of one type, for a widget's state read (see
 * driver.ts newestPerStateKey): all of them when `stateKey` is null, else the one
 * with that key, if any. Full events (with `room_id`), as the Widget API wants.
 * Throws when the server does not answer, so the pump can fall back.
 */
const stateInFlight = new Map<string, Promise<(StateEvent & { room_id?: string })[]>>();

export async function currentRoomState(
  s: SessionInfo,
  roomId: string,
  eventType: string,
  stateKey: string | null,
): Promise<unknown[]> {
  // A widget starting up reads several types at once: share one /state fetch
  // while it is in flight (never cached beyond that — reads must be current).
  const key = `${s.userId} ${roomId}`;
  let pending = stateInFlight.get(key);
  if (!pending) {
    pending = (async () => {
      const res = await csFetch(s, `/rooms/${encodeURIComponent(roomId)}/state`);
      if (!res.ok) throw new Error(`room state: ${res.status}`);
      return (await res.json()) as (StateEvent & { room_id?: string })[];
    })().finally(() => stateInFlight.delete(key));
    stateInFlight.set(key, pending);
  }
  const all = await pending;
  return all
    .filter((e) => e.type === eventType && (stateKey === null || e.state_key === stateKey))
    .map((e) => (e.room_id ? e : { ...e, room_id: roomId }));
}

/**
 * MSC4143 RTC transport discovery, for call widgets (Element Call). Newer EC
 * builds ask the hosting client via the `org.matrix.msc4515.get_rtc_transports`
 * widget action and — if the client can't answer — fall back to their OWN app
 * config (the public sfu.call.element.io), silently splitting a call across
 * SFUs. Answer from the homeserver's unstable endpoint, then from the server's
 * well-known `org.matrix.msc4143.rtc_foci` (same object shape). Returns [] if
 * neither is available. (Shim until the vendored rust-sdk ships upstream #6791,
 * which moves this into the widget machine.)
 */
export async function getRtcTransports(s: SessionInfo): Promise<unknown[]> {
  try {
    const token = await s.getToken();
    const res = await fetch(
      `${s.baseUrl}/_matrix/client/unstable/org.matrix.msc4143/rtc/transports`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (res.ok) {
      const body = (await res.json()) as { rtc_transports?: unknown[] };
      if (Array.isArray(body.rtc_transports)) return body.rtc_transports;
    }
  } catch {
    /* endpoint missing/unreachable — try well-known */
  }
  try {
    const domain = s.userId.split(":").slice(1).join(":");
    const res = await fetch(`https://${domain}/.well-known/matrix/client`);
    if (res.ok) {
      const wk = (await res.json()) as Record<string, unknown>;
      const foci = wk["org.matrix.msc4143.rtc_foci"];
      if (Array.isArray(foci)) return foci;
    }
  } catch {
    /* no transports discoverable */
  }
  return [];
}

/** Widget state events set in a room. */
export async function fetchRoomWidgets(s: SessionInfo, roomId: string): Promise<DiscoveredWidget[]> {
  return widgetsFromState(await fetchRoomState(s, roomId));
}

function widgetsFromState(events: StateEvent[]): DiscoveredWidget[] {
  const widgetEvents = events
    .filter((e) => (WIDGET_STATE_TYPES as readonly string[]).includes(e.type))
    .map((e) => ({ stateKey: e.state_key, content: e.content }));
  return parseRoomWidgets(widgetEvents);
}

/** At most this many heroes name a room (the spec's "first 5 members"). */
const MAX_HEROES = 5;

const MXC_RE = /^mxc:\/\/[^/]+\/[^/?#]+$/;

function nonEmpty(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v : undefined;
}

/**
 * Name the room after its other members (the spec's "Calculating the display
 * name for a room", worded like Element): "Alice", "Alice and Bob",
 * "Alice and 3 others"; "Empty room" (or "Empty room (was Alice)") when only
 * the user is left. `others` counts joined + invited members besides the user.
 */
function heroesToName(names: string[], others: number): string {
  if (others <= 0) {
    return names.length ? `Empty room (was ${names.join(", ")})` : "Empty room";
  }
  if (names.length === 0) return "Empty room";
  if (names.length === 1 && others <= 1) return names[0];
  if (names.length === 2 && others <= 2) return `${names[0]} and ${names[1]}`;
  const rest = others - 1;
  return `${names[0]} and ${rest} other${rest === 1 ? "" : "s"}`;
}

/**
 * Display name + avatar for a room row, from its state events:
 * `m.room.name` → `m.room.canonical_alias` → the room's heroes (DMs and other
 * unnamed rooms) → the room id when the state says nothing at all.
 *
 * Heroes come from the `/sync` room `summary` when given (the server picks them;
 * lazy-loading delivers their member events), else from the member events in a
 * full `/state` response (joined/invited first, oldest first). The avatar is
 * `m.room.avatar`, else — for a 1:1 room — the other member's avatar, like
 * Element. Only mxc:// URIs are returned; the UI fetches them as authenticated
 * thumbnails.
 */
export function roomSummaryFromState(
  events: readonly StateEvent[],
  roomId: string,
  ownUserId: string,
  summary?: SyncRoomSummary,
): { name: string; avatarUrl?: string } {
  const named = (type: string) => events.find((e) => e.type === type && e.state_key === "")?.content;
  const roomAvatar = nonEmpty(named("m.room.avatar")?.url);
  const avatarUrl = roomAvatar && MXC_RE.test(roomAvatar) ? roomAvatar : undefined;
  const name = nonEmpty(named("m.room.name")?.name) ?? nonEmpty(named("m.room.canonical_alias")?.alias);
  if (name) return { name, avatarUrl };

  const members = events.filter((e) => e.type === "m.room.member" && e.state_key !== ownUserId);
  const memberOf = (userId: string) => members.find((e) => e.state_key === userId);
  const isIn = (e: StateEvent) => e.content.membership === "join" || e.content.membership === "invite";

  let heroIds: string[];
  let others: number;
  if (summary?.["m.heroes"]) {
    heroIds = summary["m.heroes"]
      .filter((id): id is string => typeof id === "string" && id !== ownUserId)
      .slice(0, MAX_HEROES);
    const joined = summary["m.joined_member_count"];
    const invited = summary["m.invited_member_count"];
    // Counts include the user; without them, the heroes are all we know.
    const counted = typeof joined === "number" || typeof invited === "number";
    if (!counted && heroIds.length === 0) return { name: roomId, avatarUrl };
    others = counted ? (joined ?? 0) + (invited ?? 0) - 1 : heroIds.length;
  } else {
    const byAge = (a: StateEvent, b: StateEvent) =>
      (a.origin_server_ts ?? 0) - (b.origin_server_ts ?? 0) || a.state_key.localeCompare(b.state_key);
    const present = members.filter(isIn).sort(byAge);
    // Nobody else here: name it after who left (spec), if anyone did.
    const pool = present.length ? present : [...members].sort(byAge);
    heroIds = pool.slice(0, MAX_HEROES).map((e) => e.state_key);
    others = present.length;
    // No state at all (fetch failed): don't claim the room is empty.
    if (heroIds.length === 0 && !events.some((e) => e.type === "m.room.member")) {
      return { name: roomId, avatarUrl };
    }
  }

  const heroNames = heroIds.map((id) => nonEmpty(memberOf(id)?.content.displayname) ?? id);
  let dmAvatar: string | undefined;
  if (!avatarUrl && others === 1 && heroIds.length === 1) {
    const a = nonEmpty(memberOf(heroIds[0])?.content.avatar_url);
    if (a && MXC_RE.test(a)) dmAvatar = a;
  }
  return { name: heroesToName(heroNames, others), avatarUrl: avatarUrl ?? dmAvatar };
}

/** Progress snapshot while {@link listRooms} streams rooms in. */
export interface RoomsProgress {
  /** Total joined rooms (known up front from `/joined_rooms`). */
  total: number;
  /** How many have finished loading so far. */
  loaded: number;
  /** The rooms loaded so far (a fresh array each tick, safe to store in state). */
  rooms: RoomSummary[];
}

/** Concurrent per-room state fetches. Enough to be quick, few enough that an
 * account with thousands of rooms doesn't melt the browser or get rate-limited. */
const ROOM_FETCH_CONCURRENCY = 12;
/** Don't flush progress to the UI more than ~4×/s (avoids re-render storms). */
const PROGRESS_FLUSH_MS = 250;

/**
 * List the user's joined rooms with their widgets, via the CS API
 * (`/joined_rooms` + per-room state). Independent of sliding-sync timing, so the
 * list is available immediately after login/restore.
 *
 * For accounts with thousands of rooms the naive `Promise.all` over every room's
 * full state both hammered the server and showed nothing until the LAST room
 * finished. Instead we learn the total immediately, then pull room state through
 * a bounded worker pool, streaming partial results via `onProgress` so the list
 * appears at once (with a count) and fills in. `signal` cancels in flight.
 */
export async function listRooms(
  s: SessionInfo,
  onProgress?: (p: RoomsProgress) => void,
  signal?: AbortSignal,
): Promise<RoomSummary[]> {
  const res = await csFetch(s, `/joined_rooms`, { signal });
  if (!res.ok) return [];
  const ids = ((await res.json()) as { joined_rooms?: string[] }).joined_rooms ?? [];
  const total = ids.length;
  const rooms: RoomSummary[] = [];
  onProgress?.({ total, loaded: 0, rooms: [] });
  if (total === 0) return rooms;

  let loaded = 0;
  let cursor = 0;
  let lastFlush = 0;
  const flush = (force: boolean) => {
    const now = Date.now();
    if (force || now - lastFlush >= PROGRESS_FLUSH_MS) {
      lastFlush = now;
      onProgress?.({ total, loaded, rooms: rooms.slice() });
    }
  };

  const worker = async () => {
    while (cursor < ids.length) {
      if (signal?.aborted) return;
      const id = ids[cursor++];
      const state = await fetchRoomState(s, id, signal).catch(() => [] as StateEvent[]);
      rooms.push({ id, ...roomSummaryFromState(state, id, s.userId), widgets: widgetsFromState(state) });
      loaded++;
      flush(false);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(ROOM_FETCH_CONCURRENCY, total) }, () => worker()),
  );
  flush(true);
  return rooms;
}

/**
 * Sync filter that returns, for every joined room, just its widget, name and
 * avatar state (plus the heroes' member events) and no timeline or other noise.
 * One `/sync` replaces thousands of per-room `/state` calls when surfacing
 * widget rooms across a large account.
 */
const WIDGET_SCAN_FILTER = {
  presence: { not_types: ["*"] },
  account_data: { not_types: ["*"] },
  room: {
    timeline: { limit: 0 },
    ephemeral: { not_types: ["*"] },
    account_data: { not_types: ["*"] },
    state: {
      lazy_load_members: true,
      // m.room.member: with lazy_load_members and no timeline the server sends
      // only the heroes' member events (names for rooms without m.room.name).
      types: [
        ...WIDGET_STATE_TYPES,
        "m.room.name",
        "m.room.canonical_alias",
        "m.room.avatar",
        "m.room.member",
      ],
    },
  },
};

/**
 * List joined rooms with their widgets via a single filtered `/sync` instead of
 * one `/state` request per room. This is the scalable path for accounts with
 * thousands of rooms: the server returns every room's name + widget state in one
 * response, from which we build the summaries and (client-side) surface the ones
 * that actually carry a widget. Falls back to {@link listRooms} on the caller's
 * side if the server rejects the request.
 *
 * `onProgress` fires the total up front (from `/joined_rooms`) so the UI can show
 * a count immediately, then once more with the parsed rooms. `signal` cancels.
 */
export async function listRoomsViaSync(
  s: SessionInfo,
  onProgress?: (p: RoomsProgress) => void,
  signal?: AbortSignal,
): Promise<RoomSummary[]> {
  // Instant count so the UI isn't blank while /sync computes.
  const jr = await csFetch(s, `/joined_rooms`, { signal });
  const total = jr.ok
    ? (((await jr.json()) as { joined_rooms?: string[] }).joined_rooms ?? []).length
    : 0;
  onProgress?.({ total, loaded: 0, rooms: [] });

  const filter = encodeURIComponent(JSON.stringify(WIDGET_SCAN_FILTER));
  const res = await csFetch(s, `/sync?timeout=0&filter=${filter}`, { signal });
  if (!res.ok) throw new Error(`sync scan failed: ${res.status} ${await res.text()}`);
  const data = (await res.json()) as {
    rooms?: {
      join?: Record<string, { state?: { events?: StateEvent[] }; summary?: SyncRoomSummary }>;
    };
  };
  const join = data.rooms?.join ?? {};
  const rooms: RoomSummary[] = Object.entries(join).map(([id, r]) => {
    const events = r.state?.events ?? [];
    return {
      id,
      ...roomSummaryFromState(events, id, s.userId, r.summary),
      widgets: widgetsFromState(events),
    };
  });
  onProgress?.({ total: total || rooms.length, loaded: rooms.length, rooms });
  return rooms;
}

/**
 * Join a room, or accept a pending invite to it (the same call). Joining a room
 * we are already in is a no-op on the server, so callers need not check first.
 * The room id's server part is passed as `server_name`, so a room on another
 * homeserver can be joined over federation.
 */
export async function joinRoom(s: SessionInfo, roomId: string): Promise<void> {
  const server = roomId.split(":").slice(1).join(":");
  const query = server ? `?server_name=${encodeURIComponent(server)}` : "";
  const res = await csFetch(s, `/join/${encodeURIComponent(roomId)}${query}`, { method: "POST", body: "{}" });
  if (res.ok) return;
  const body = await res.text();
  if (res.status === 403) throw new Error(`You are not invited to ${roomId}, or the room does not let you in (${body}).`);
  throw new Error(`joining ${roomId} failed: ${res.status} ${body}`);
}

/** Create a fresh private room, returning its id. */
export async function createRoom(s: SessionInfo, name: string): Promise<string> {
  const res = await csFetch(s, `/createRoom`, {
    method: "POST",
    body: JSON.stringify({ name, preset: "private_chat" }),
  });
  if (!res.ok) throw new Error(`createRoom failed: ${res.status} ${await res.text()}`);
  return ((await res.json()) as { room_id: string }).room_id;
}

/**
 * Write a widget into a room as an `im.vector.modular.widgets` state event.
 * `overrideUrl` supplies the URL for custom widgets (app.url is empty there).
 */
export async function addWidgetToRoom(
  s: SessionInfo,
  roomId: string,
  app: WidgetApp,
  overrideUrl?: string,
): Promise<DiscoveredWidget> {
  const widgetId = `marcade-${app.id}-${Date.now().toString(36)}`;
  const rawUrl = app.custom ? (overrideUrl ?? "") : app.url;
  if (!rawUrl) throw new Error("a widget URL is required");
  const content = {
    type: app.type,
    // Store the TEMPLATE ($placeholders intact), like Element does — clients
    // resolve at render time (openWidget → resolveWidgetUrl). Storing a
    // resolved URL broke deep-link dedupe (the per-install matrix_widget_id
    // made every comparison miss, stacking one state event per visit) and
    // leaked user id/device id into room state for no benefit.
    url: rawUrl,
    name: app.name,
    creatorUserId: s.userId,
    // Spec meaning (matrix-widget-api IWidget): true = the client starts talking
    // right after the iframe loads; false = it waits for the widget's
    // `content_loaded`. None of the widgets we host send `content_loaded` — the
    // matrix-widget-toolkit ones don't, and matrix-js-sdk widgets built with
    // `createRoomWidgetClient(…, sendContentLoaded = false)` don't either — so
    // `true` is the honest value. Writing `false` (as we used to, for anything
    // that looked like a toolkit URL) tells OTHER clients to wait for a message
    // that never comes, which hangs the widget for them.
    waitForIframeLoad: true,
    data: { title: app.name },
  };
  const res = await csFetch(
    s,
    `/rooms/${encodeURIComponent(roomId)}/state/im.vector.modular.widgets/${encodeURIComponent(widgetId)}`,
    { method: "PUT", body: JSON.stringify(content) },
  );
  if (!res.ok) throw new Error(`addWidget failed: ${res.status} ${await res.text()}`);
  // Hand back the widget we just wrote so callers don't need a state re-fetch.
  return {
    widgetId,
    rawUrl,
    name: app.name,
    type: app.type,
    waitForIframeLoad: true,
    data: content.data,
  };
}

// ---------------------------------------------------------------------------
// v2 link helpers (ADR 0021): resolve a room id or alias, check membership,
// join with `via` servers. A room id without a server part (room v12) joins
// via the alias's servers or the user's own homeserver.
// ---------------------------------------------------------------------------

export interface ResolvedRoom {
  roomId: string;
  /** Servers to join through (`server_name`), best first. */
  via: string[];
}

export async function resolveRoom(
  s: SessionInfo,
  idOrAlias: string,
  /** `?via=` servers from the link — the only ones a v12 room id comes with. */
  viaHints: readonly string[] = [],
): Promise<ResolvedRoom> {
  const server = (x: string) => {
    const i = x.indexOf(":");
    return i > 0 ? x.slice(i + 1) : "";
  };
  if (!idOrAlias.startsWith("#")) {
    const via = [server(idOrAlias), ...viaHints].filter((v, i, a) => v && a.indexOf(v) === i);
    return { roomId: idOrAlias, via: via.slice(0, 3) };
  }
  const res = await csFetch(s, `/directory/room/${encodeURIComponent(idOrAlias)}`);
  if (!res.ok) throw new Error(`Room ${idOrAlias} was not found (${res.status}).`);
  const body = (await res.json()) as { room_id: string; servers?: string[] };
  const via = [server(idOrAlias), ...(body.servers ?? [])].filter((v, i, a) => v && a.indexOf(v) === i);
  return { roomId: body.room_id, via: via.slice(0, 3) };
}

/** The user's membership in a room ("join", "invite", "leave", …), or null if unknown/none. */
export async function myMembership(s: SessionInfo, roomId: string): Promise<string | null> {
  const res = await csFetch(
    s,
    `/rooms/${encodeURIComponent(roomId)}/state/m.room.member/${encodeURIComponent(s.userId)}`,
  );
  if (res.ok) {
    const c = (await res.json()) as { membership?: string };
    if (c.membership) return c.membership;
  }
  // The member-state read can fail for a room we ARE in (seen with a room
  // version 12 id, `!<hash>` without a server part: the page offered "Join" to
  // members). Before telling a member to join, ask the server which rooms we
  // are in.
  const joined = await csFetch(s, "/joined_rooms").catch(() => null);
  if (joined?.ok) {
    const { joined_rooms } = (await joined.json()) as { joined_rooms?: string[] };
    if (joined_rooms?.includes(roomId)) return "join";
  }
  return null;
}

/**
 * The room lives on another server and only Matrix accounts may join it (ADR 0035 amd. 2,
 * wireframe B4). Shown as a page, not as an error text.
 */
export class MatrixOnlyRoomError extends Error {
  constructor() {
    super("This room is for Matrix users.");
    this.name = "MatrixOnlyRoomError";
  }
}

/** The server whose user created a room (from the create event's sender), or null. */
export async function roomHomeServer(s: SessionInfo, roomId: string): Promise<string | null> {
  const res = await csFetch(s, `/rooms/${encodeURIComponent(roomId)}/state/m.room.create/?format=event`);
  if (!res.ok) return null;
  const ev = (await res.json()) as { sender?: string; content?: { creator?: string } };
  const who = ev.sender ?? ev.content?.creator ?? "";
  const i = who.indexOf(":");
  return i > 0 ? who.slice(i + 1) : null;
}

/** The signed-in user's display name, or null. */
export async function myDisplayName(s: SessionInfo): Promise<string | null> {
  const res = await csFetch(s, `/profile/${encodeURIComponent(s.userId)}/displayname`);
  if (!res.ok) return null;
  const n = ((await res.json()) as { displayname?: string }).displayname?.trim();
  return n || null;
}

/** Join through `via` servers; returns the joined room id. */
export async function joinVia(s: SessionInfo, idOrAlias: string, via: string[]): Promise<string> {
  const q = via.map((v) => `server_name=${encodeURIComponent(v)}`).join("&");
  const res = await csFetch(s, `/join/${encodeURIComponent(idOrAlias)}${q ? `?${q}` : ""}`, {
    method: "POST",
    body: "{}",
  });
  if (res.ok) return ((await res.json()) as { room_id: string }).room_id;
  const body = await res.text();
  if (res.status === 403) {
    // ADR 0035: an account made with "Play" only gets into rooms on marcade.app.
    if (/^@guest_[a-z2-7]+:marcade\.app$/.test(s.userId)) throw new MatrixOnlyRoomError();
    throw new Error(`This room does not let you in: you need an invite, or the room must be public.`);
  }
  throw new Error(`Joining failed: ${res.status} ${body}`);
}

/** Room name (for a page header), falling back to the id. */
export async function roomName(s: SessionInfo, roomId: string): Promise<string> {
  const res = await csFetch(s, `/rooms/${encodeURIComponent(roomId)}/state/m.room.name/`);
  if (!res.ok) return roomId;
  return ((await res.json()) as { name?: string }).name || roomId;
}
