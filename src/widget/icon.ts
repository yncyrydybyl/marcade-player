/**
 * Widget icon derivation (pure — unit-tested in node).
 *
 * Wherever widgets are listed (room-row chips, the open-widget tab strip) we
 * show a small icon, tried in order:
 *  1. the widget event's `data.avatar_url` (an mxc:// URI), resolved to the
 *     homeserver's media *thumbnail* endpoint (small, server-side cropped);
 *  2. the widget origin's `/favicon.ico`;
 *  3. a generic glyph (rendered by ui/WidgetIcon.tsx when every <img> errors).
 *
 * Both network sources can legitimately fail — MSC3916 servers require auth on
 * media (a bare <img> gets a 401) and many widgets ship no favicon — so the
 * <img> onerror chain, not this module, decides what finally renders. No other
 * hosts are ever contacted: only the HS media endpoint and the widget's own
 * origin.
 */
import type { DiscoveredWidget } from "./discovery";

/** Thumbnail edge for the small list icons (fits 16–20 CSS px on hidpi). */
const ICON_THUMB_PX = 64;

/**
 * Resolve an mxc:// URI to the homeserver's v3 thumbnail endpoint, or null for
 * anything that isn't a well-formed mxc URI (never throws; never passes a
 * non-mxc value through, so a widget can't smuggle an arbitrary URL here).
 */
export function mxcToThumbnailUrl(
  mxc: string,
  baseUrl: string,
  size: number = ICON_THUMB_PX,
): string | null {
  const m = /^mxc:\/\/([^/]+)\/([^/?#]+)$/.exec(mxc);
  if (!m || !baseUrl) return null;
  const [, server, mediaId] = m;
  return (
    `${baseUrl.replace(/\/+$/, "")}/_matrix/media/v3/thumbnail/` +
    `${encodeURIComponent(server)}/${encodeURIComponent(mediaId)}` +
    `?width=${size}&height=${size}&method=crop`
  );
}

/** `https://<origin>/favicon.ico` for the widget's own origin, or null. */
export function widgetFaviconUrl(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    // https only — the raw url is validated elsewhere before it reaches an
    // iframe, but the icon path must not become a downgrade/scheme loophole.
    if (u.protocol !== "https:") return null;
    return `${u.origin}/favicon.ico`;
  } catch {
    return null; // template-only or malformed URL → no favicon source
  }
}

/**
 * Ordered icon source URLs for a widget: HS-thumbnailed avatar first, then the
 * origin favicon. Empty when neither is derivable (caller renders a glyph).
 */
export function widgetIconSources(
  w: Pick<DiscoveredWidget, "rawUrl" | "avatarUrl">,
  baseUrl: string,
): string[] {
  const out: string[] = [];
  const thumb = w.avatarUrl ? mxcToThumbnailUrl(w.avatarUrl, baseUrl) : null;
  if (thumb) out.push(thumb);
  const favicon = widgetFaviconUrl(w.rawUrl);
  if (favicon) out.push(favicon);
  return out;
}

/**
 * The AUTHENTICATED thumbnail endpoint (MSC3916 / Matrix v1.11,
 * `/_matrix/client/v1/media/thumbnail`). Modern Synapse serves new media only
 * here, with a bearer token — which a bare <img> cannot send. ui/MediaImage.tsx
 * fetches it with the session token and renders a blob: URL. Same mxc
 * validation as {@link mxcToThumbnailUrl}.
 */
export function mxcToAuthedThumbnailUrl(
  mxc: string,
  baseUrl: string,
  size: number = ICON_THUMB_PX,
): string | null {
  const m = /^mxc:\/\/([^/]+)\/([^/?#]+)$/.exec(mxc);
  if (!m || !baseUrl) return null;
  const [, server, mediaId] = m;
  return (
    `${baseUrl.replace(/\/+$/, "")}/_matrix/client/v1/media/thumbnail/` +
    `${encodeURIComponent(server)}/${encodeURIComponent(mediaId)}` +
    `?width=${size}&height=${size}&method=crop`
  );
}

/** Hostname of the widget's URL for a human subtitle ("neoboard.example"), or "". */
export function widgetHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname;
  } catch {
    return "";
  }
}
