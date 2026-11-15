/**
 * Browser history for the Player's views (pure, unit-tested).
 *
 * Every view — a section tab, or an open widget — is its own history entry,
 * so the browser's Back/Forward walk through what the user saw instead of
 * leaving the Player (#20, #28). The entry carries the view in `history.state`;
 * the URL mirrors it so a reload or a shared link lands on the same view:
 *
 * - `/`                        Rooms (the first screen)
 * - `/?tab=apps`, `?tab=wishes` the other sections
 * - `/?widget=<url>&room=<id>` an open widget (the existing deep-link form)
 */
export type Tab = "rooms" | "apps" | "wishes";

const TAB_IDS: readonly Tab[] = ["rooms", "apps", "wishes"];

export interface NavEntry {
  /** Marks entries we wrote, so foreign `history.state` is never trusted. */
  marcade: 1;
  tab: Tab;
  /** Key of the open widget shown, or null for the section view. */
  widget: string | null;
}

export function navEntry(tab: Tab, widget: string | null): NavEntry {
  return { marcade: 1, tab, widget };
}

export function isNavEntry(v: unknown): v is NavEntry {
  const e = v as NavEntry | null;
  return !!e && e.marcade === 1 && TAB_IDS.includes(e.tab) && (e.widget === null || typeof e.widget === "string");
}

/** The section named by `?tab=` (Rooms when absent or unknown). */
export function tabFromSearch(search: string): Tab {
  const t = new URLSearchParams(search).get("tab");
  return TAB_IDS.includes(t as Tab) ? (t as Tab) : "rooms";
}

/** The address-bar URL for a view: path plus at most one query. */
export function navUrl(path: string, tab: Tab, widget?: { rawUrl: string; roomId: string } | null): string {
  if (widget) return `${path}?${new URLSearchParams({ widget: widget.rawUrl, room: widget.roomId })}`;
  return tab === "rooms" ? path : `${path}?tab=${tab}`;
}

/**
 * How a view change goes into history: the first entry and an unchanged view
 * replace (no duplicate entries), any other change pushes. While the same
 * widget stays on screen the section behind it may change without a new entry.
 */
export function navAction(current: unknown, next: NavEntry): "push" | "replace" {
  if (!isNavEntry(current)) return "replace";
  if (next.widget !== null) return current.widget === next.widget ? "replace" : "push";
  return current.widget === null && current.tab === next.tab ? "replace" : "push";
}
