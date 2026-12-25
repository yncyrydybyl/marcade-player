/**
 * App vs. installation (ADR 0016 + amendment). Every widget in a room is an
 * *installation*; installations of the same *app* collapse into one tile.
 *
 * Identity, first match wins: (1) app space id — not read yet (S1); (2) the
 * catalog app whose version-independent URL prefix matches; (3) origin + path
 * of the URL (an *unlisted* app).
 */
import { appBaseOf, type WidgetApp } from "../apps/catalog";
import type { RoomSummary } from "../matrix/api";
import type { DiscoveredWidget } from "../widget/discovery";

export interface Place {
  roomId: string;
  roomName: string;
  widget: DiscoveredWidget;
}

export interface AppTile {
  /** Identity key: the catalog id, or the URL base of an unlisted app. */
  key: string;
  name: string;
  /** The catalog entry, when the app is listed. */
  app?: WidgetApp;
  /** Where it is installed (Shared circle). Empty for store-only tiles. */
  places: Place[];
  inStore: boolean;
}

/** Origin + path without query/hash: the identity of an unlisted app. */
function unlistedKey(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.replace(/\$[a-z_.0-9]+/gi, "x"));
    return u.origin + u.pathname.replace(/\/+$/, "/");
  } catch {
    return rawUrl;
  }
}

export function appForUrl(rawUrl: string, catalog: WidgetApp[]): WidgetApp | undefined {
  const base = appBaseOf(rawUrl);
  if (!base) return undefined;
  return catalog.find((a) => !a.custom && a.url && appBaseOf(a.url) === base);
}

export function identityOf(rawUrl: string, catalog: WidgetApp[]): string {
  return appForUrl(rawUrl, catalog)?.id ?? appBaseOf(rawUrl) ?? unlistedKey(rawUrl);
}

/** Collapse all room installations into app tiles, most-used first. */
export function sharedApps(rooms: RoomSummary[], catalog: WidgetApp[]): AppTile[] {
  const byKey = new Map<string, AppTile>();
  for (const r of rooms) {
    for (const w of r.widgets) {
      const app = appForUrl(w.rawUrl, catalog);
      const key = app?.id ?? identityOf(w.rawUrl, catalog);
      let t = byKey.get(key);
      if (!t) {
        t = { key, name: app?.name || w.name || hostOf(w.rawUrl), app, places: [], inStore: !!app };
        byKey.set(key, t);
      }
      t.places.push({ roomId: r.id, roomName: r.name || r.id, widget: w });
    }
  }
  return [...byKey.values()].sort((a, b) => b.places.length - a.places.length || a.name.localeCompare(b.name));
}

/** All = the union of Shared and Store, one tile per identity (ADR 0016 §3). */
export function allApps(shared: AppTile[], catalog: WidgetApp[]): AppTile[] {
  const out = [...shared];
  const seen = new Set(shared.map((t) => t.key));
  for (const a of catalog) {
    if (a.custom || seen.has(a.id)) continue;
    out.push({ key: a.id, name: a.name, app: a, places: [], inStore: true });
  }
  return out;
}

export function hostOf(url: string): string {
  try {
    return new URL(url.replace(/\$[a-z_.0-9]+/gi, "x")).hostname;
  } catch {
    return url;
  }
}

/** Case- and accent-insensitive substring match on name, id and tagline. */
export function matches(t: AppTile, q: string): boolean {
  const n = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const needle = n(q.trim());
  if (!needle) return true;
  return [t.name, t.key, t.app?.tagline ?? "", ...t.places.map((p) => p.roomName)].some((s) =>
    n(s).includes(needle),
  );
}
