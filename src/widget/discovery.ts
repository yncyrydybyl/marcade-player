/**
 * Widget discovery from room state / account data (ADR 0007).
 *
 * The rust-sdk does not build WidgetSettings from a state event (that path is
 * "currently unimplemented"), so we parse the widget state events ourselves.
 * Room widgets live in state events; user widgets live in account data.
 *
 * Clean-room from the widget spec; NOT copied from Element Web / aurora (ADR 0009).
 */

/** Canonical (m.widget) and legacy (im.vector.modular.widgets) state event types. */
export const WIDGET_STATE_TYPES = [
  "m.widget",
  "im.vector.modular.widgets",
] as const;

/** The account-data event type holding a user's personal widgets. */
export const USER_WIDGET_ACCOUNT_DATA_TYPE = "m.widgets";

export interface DiscoveredWidget {
  widgetId: string;
  /** Raw url with `$placeholders` still present (resolve via template.ts). */
  rawUrl: string;
  name?: string;
  type?: string;
  /** Whether the widget wants ContentLoad before init (initAfterContentLoad). */
  waitForIframeLoad: boolean;
  /**
   * The widget's icon as an mxc:// URI (`data.avatar_url` per the widget spec),
   * surfaced so the UI can render it without digging through `data`. Only mxc
   * URIs are accepted — an http(s) value here would let a widget event point the
   * client at an arbitrary tracking pixel.
   */
  avatarUrl?: string;
  /** Additional data blob from the widget event (creatorUserId, data, ...). */
  data?: Record<string, unknown>;
}

/** Minimal shape of a widget event's content, tolerant of both schemas. */
interface WidgetContent {
  url?: string;
  type?: string;
  name?: string;
  waitForIframeLoad?: boolean;
  data?: Record<string, unknown>;
  // legacy nesting: some clients wrap the widget under a `widget` key
  widget?: WidgetContent;
}

/**
 * Parse one widget state event's content + its state_key (the widget id) into a
 * DiscoveredWidget, or null if it carries no url (a redacted/removed widget).
 */
export function parseWidgetEvent(
  stateKey: string,
  content: unknown,
): DiscoveredWidget | null {
  const c = (content ?? {}) as WidgetContent;
  const w = c.widget ?? c; // unwrap legacy nesting
  if (!w || typeof w.url !== "string" || w.url.length === 0) {
    return null; // no url → not an active widget
  }
  const avatar = w.data?.avatar_url;
  return {
    widgetId: stateKey,
    rawUrl: w.url,
    name: typeof w.name === "string" ? w.name : undefined,
    type: typeof w.type === "string" ? w.type : undefined,
    waitForIframeLoad: w.waitForIframeLoad !== false, // default true
    avatarUrl:
      typeof avatar === "string" && avatar.startsWith("mxc://") ? avatar : undefined,
    data: w.data,
  };
}

/** Parse a batch of state events (any of the widget types) into widgets. */
export function parseRoomWidgets(
  events: readonly { stateKey: string; content: unknown }[],
): DiscoveredWidget[] {
  const out: DiscoveredWidget[] = [];
  for (const e of events) {
    const parsed = parseWidgetEvent(e.stateKey, e.content);
    if (parsed) out.push(parsed);
  }
  return out;
}

/**
 * The name to show for a widget (tab labels, the consent dialog): the event's
 * `name`, else its `data.title`, else `fallback` (e.g. the catalog app's name),
 * else the widget URL's host, else its id (the state key). Both name fields are
 * chosen by whoever wrote the widget event, so callers that ask for trust (the
 * consent dialog) show the widget's origin next to it.
 */
export function widgetDisplayName(
  w: Pick<DiscoveredWidget, "widgetId" | "rawUrl" | "name" | "data">,
  fallback?: string,
): string {
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  let host = "";
  try {
    host = new URL(w.rawUrl).hostname;
  } catch {
    /* template-only or malformed URL */
  }
  return text(w.name) || text(w.data?.title) || text(fallback) || host || w.widgetId;
}
