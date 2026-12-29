/**
 * v2 path routes (ADR 0021 + amendment). The path is the shareable link:
 *
 *   /                         Home
 *   /a/<appId>                App page (catalog id, or an app space `!id` / `#alias`)
 *   /r/<roomIdOrAlias>        Room page: its apps + "Add app"
 *   /r/<room>/<widgetId>      Running room app, full screen
 *   /r/<room>/~<appId>        Personal app in a room's context (ADR 0021 amd.; not yet built)
 *
 * Segments are percent-encoded: room ids carry `!`/`:`, aliases `#`.
 * The v1 query link `?widget=<url>&room=<id>` stays supported by the App itself.
 */
export type Route =
  | { kind: "home" }
  | { kind: "app"; appId: string }
  | { kind: "room"; room: string }
  | { kind: "widget"; room: string; widgetId: string }
  | { kind: "personal"; room: string; appId: string };

function dec(s: string): string | null {
  try {
    const v = decodeURIComponent(s).trim();
    return v ? v : null;
  } catch {
    return null;
  }
}

export function parseRoute(pathname: string): Route {
  const parts = pathname.split("/").filter(Boolean);
  if (parts[0] === "a" && parts.length === 2) {
    const appId = dec(parts[1]!);
    if (appId) return { kind: "app", appId };
  }
  if (parts[0] === "r" && (parts.length === 2 || parts.length === 3)) {
    const room = dec(parts[1]!);
    if (room && parts.length === 2) return { kind: "room", room };
    const third = parts[2] !== undefined ? dec(parts[2]) : null;
    if (room && third) {
      if (third.startsWith("~") && third.length > 1) return { kind: "personal", room, appId: third.slice(1) };
      return { kind: "widget", room, widgetId: third };
    }
  }
  return { kind: "home" };
}

export function routePath(r: Route): string {
  const e = encodeURIComponent;
  switch (r.kind) {
    case "home":
      return "/";
    case "app":
      return `/a/${e(r.appId)}`;
    case "room":
      return `/r/${e(r.room)}`;
    case "widget":
      return `/r/${e(r.room)}/${e(r.widgetId)}`;
    case "personal":
      return `/r/${e(r.room)}/${e("~" + r.appId)}`;
  }
}

/** The server part of a room id or alias (`!x:server` / `#x:server`), for join `via`. */
export function serverOf(roomIdOrAlias: string): string | null {
  const i = roomIdOrAlias.indexOf(":");
  return i > 0 && i < roomIdOrAlias.length - 1 ? roomIdOrAlias.slice(i + 1) : null;
}

/**
 * Room version 12 ids have no server part (`!<hash>`), so a link with one alone
 * gives a non-member's homeserver nothing to join through. Links to such a room
 * carry `?via=<server>` (the sharer's server is in the room), like matrix.to's.
 */
export function withVia(url: string, room: string, server: string | null | undefined): string {
  if (!room.startsWith("!") || serverOf(room) || !server) return url;
  const u = new URL(url);
  u.searchParams.set("via", server);
  return u.toString();
}

/** The `via` servers of the current link (see {@link withVia}). */
export function viaFromSearch(search: string): string[] {
  return new URLSearchParams(search)
    .getAll("via")
    .map((v) => v.trim())
    .filter(Boolean);
}
