/**
 * Thin Matrix Client-Server API helpers over raw HTTP.
 *
 * The trimmed rust-sdk FFI exposes room listing (`client.rooms()`) but not
 * state-event writes, so adding a widget (an `im.vector.modular.widgets` state
 * event) and creating rooms go through the CS API directly, authenticated with
 * the session access token. Reads (a room's widgets) use the same path.
 */

import { WIDGET_STATE_TYPES, parseRoomWidgets, type DiscoveredWidget } from "../widget/discovery";
import { resolveWidgetUrl } from "../widget/template";
import type { WidgetApp } from "../apps/catalog";

export interface SessionInfo {
  baseUrl: string;
  accessToken: string;
  userId: string;
  deviceId: string;
}

/** Pull the bits we need for CS-API calls out of the authenticated FFI client. */
export async function getSessionInfo(client: any, baseUrl: string): Promise<SessionInfo> {
  const session = await client.session();
  return {
    baseUrl,
    accessToken: session.accessToken,
    userId: client.userId(),
    deviceId: client.deviceId(),
  };
}

export interface RoomSummary {
  id: string;
  name: string;
  avatarUrl?: string;
  widgets: DiscoveredWidget[];
}

async function csFetch(s: SessionInfo, path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${s.baseUrl}/_matrix/client/v3${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${s.accessToken}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
}

/** All widget state events currently set in a room. */
export async function fetchRoomWidgets(s: SessionInfo, roomId: string): Promise<DiscoveredWidget[]> {
  const res = await csFetch(s, `/rooms/${encodeURIComponent(roomId)}/state`);
  if (!res.ok) return [];
  const events = (await res.json()) as Array<{ type: string; state_key: string; content: unknown }>;
  const widgetEvents = events
    .filter((e) => (WIDGET_STATE_TYPES as readonly string[]).includes(e.type))
    .map((e) => ({ stateKey: e.state_key, content: e.content }));
  return parseRoomWidgets(widgetEvents);
}

/** List the user's rooms (via the synced FFI client) with their widgets. */
export async function listRooms(client: any, s: SessionInfo): Promise<RoomSummary[]> {
  const rooms: any[] = client.rooms() ?? [];
  const summaries = await Promise.all(
    rooms.map(async (r) => {
      const id = r.id();
      const [name, avatarUrl, widgets] = await Promise.all([
        r.displayName().catch(() => id),
        r.avatarUrl().catch(() => undefined),
        fetchRoomWidgets(s, id).catch(() => []),
      ]);
      return { id, name: name || id, avatarUrl, widgets };
    }),
  );
  return summaries;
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
): Promise<void> {
  const widgetId = `marcade-${app.id}-${Date.now().toString(36)}`;
  const rawUrl = app.custom ? (overrideUrl ?? "") : app.url;
  if (!rawUrl) throw new Error("a widget URL is required");
  const url = resolveWidgetUrl(rawUrl, {
    widgetId,
    userId: s.userId,
    roomId,
    deviceId: s.deviceId,
    baseUrl: s.baseUrl,
    clientTheme: "dark",
  });
  const content = {
    type: app.type,
    url,
    name: app.name,
    creatorUserId: s.userId,
    waitForIframeLoad: true,
    data: { title: app.name },
  };
  const res = await csFetch(
    s,
    `/rooms/${encodeURIComponent(roomId)}/state/im.vector.modular.widgets/${encodeURIComponent(widgetId)}`,
    { method: "PUT", body: JSON.stringify(content) },
  );
  if (!res.ok) throw new Error(`addWidget failed: ${res.status} ${await res.text()}`);
}
