/**
 * Curated widget catalog (Apps tab). A small, hand-picked starter set drawn from
 * the Matrix widget ecosystem survey (see matrix-widgets/OVERVIEW.md). Each entry
 * is a widget the user can drop into a room; `url` is a widget-spec template
 * ($matrix_room_id etc., resolved via widget/template.ts) or "" for a custom URL
 * the user pastes when adding. `note` flags anything that needs its own hosting.
 */

export type WidgetCategory = "Collaboration" | "Productivity" | "Media" | "Utility" | "Games";

export interface WidgetApp {
  id: string;
  name: string;
  tagline: string;
  category: WidgetCategory;
  /** Single emoji used as a lightweight, bandwidth-free icon. */
  emoji: string;
  /** Widget URL template, or "" when `custom` (the user provides the URL). */
  url: string;
  /** The widget event `type` field written into room state. */
  type: string;
  license?: string;
  /** When true, adding prompts for a URL instead of using `url`. */
  custom?: boolean;
  /** Short honest caveat (e.g. needs a backend / self-hosting). */
  note?: string;
}

/**
 * Widget-spec template appended to a hosted bundle URL so the matrix-widget
 * toolkit receives the params it needs (widgetId/user/room/base/device + client
 * theme). Placeholders are resolved by `widget/template.ts` at install time.
 */
export const STORE_URL_TEMPLATE =
  // Query-string form (NOT a `#/?…` hash): the matrix-widget-toolkit reads
  // parentUrl/widgetId only from window.location.search, and the client appends
  // those, so the widget params must live in the query too.
  //
  // Do NOT put `widgetId` here: the client (App.tsx openWidget) always appends
  // `&widgetId=<id>` when launching. A `widgetId` in the template too makes it
  // appear twice → the toolkit's `qs.parse` yields an ARRAY → its `typeof
  // widgetId === "string"` check fails → it throws `Missing parameter "widgetId"`
  // and shows the mobile/handshake-failed screen. `matrix_widget_id` (a distinct
  // key the client does NOT append) stays, for widgets that read that variant.
  "?theme=$org.matrix.msc2873.client_theme" +
  "&matrix_user_id=$matrix_user_id" +
  "&matrix_room_id=$matrix_room_id" +
  "&matrix_widget_id=$matrix_widget_id" +
  "&matrix_display_name=$matrix_display_name" +
  "&matrix_avatar_url=$matrix_avatar_url" +
  "&matrix_client_id=$org.matrix.msc2873.client_id" +
  "&matrix_client_language=$org.matrix.msc2873.client_language" +
  "&matrix_client_theme=$org.matrix.msc2873.client_theme" +
  "&matrix_base_url=$org.matrix.msc4039.matrix_base_url" +
  "&matrix_device_id=$org.matrix.msc3819.matrix_device_id";

/** A widget bundle hosted on marcade.store (its `/latest/` build). */
const STORE_APPS = "https://marcade.store/apps/";

/**
 * Element Call reads its parameters from the fragment, not the query (the
 * store's catalog entry carries the same suffix as `add_widget_url`).
 */
const ELEMENT_CALL_SUFFIX =
  "#?roomId=$matrix_room_id&userId=$matrix_user_id&deviceId=$org.matrix.msc3819.matrix_device_id" +
  "&baseUrl=$org.matrix.msc4039.matrix_base_url&displayName=$matrix_display_name" +
  "&theme=$org.matrix.msc2873.client_theme&lang=$org.matrix.msc2873.client_language";

export const CATALOG: WidgetApp[] = [
  {
    id: "net.nordeck.neoboard",
    name: "NeoBoard",
    tagline: "Collaborative whiteboard, state stored in the room.",
    category: "Collaboration",
    emoji: "🎨",
    url: `${STORE_APPS}net.nordeck.neoboard/latest/${STORE_URL_TEMPLATE}`,
    type: "m.custom",
    license: "Apache-2.0",
    note: "Hosted on marcade.store.",
  },
  {
    id: "net.nordeck.poll",
    name: "Poll",
    tagline: "Run polls and votes, results as room state.",
    category: "Productivity",
    emoji: "📊",
    url: `${STORE_APPS}net.nordeck.poll/latest/${STORE_URL_TEMPLATE}`,
    type: "m.custom",
    license: "Apache-2.0",
    note: "Hosted on marcade.store.",
  },
  {
    id: "net.nordeck.barcamp",
    name: "BarCamp",
    tagline: "Organize session boards for un-conferences.",
    category: "Productivity",
    emoji: "🗂️",
    url: `${STORE_APPS}net.nordeck.barcamp/latest/${STORE_URL_TEMPLATE}`,
    type: "m.custom",
    license: "Apache-2.0",
    note: "Hosted on marcade.store.",
  },
  {
    id: "io.element.call",
    name: "Element Call",
    tagline: "Native Matrix video calls (MatrixRTC).",
    category: "Media",
    emoji: "📞",
    url: `${STORE_APPS}io.element.call/latest/${ELEMENT_CALL_SUFFIX}`,
    type: "m.custom",
    license: "AGPL-3.0",
    note: "Hosted on marcade.store. Calls need a LiveKit SFU on your homeserver.",
  },
  {
    id: "jitsi",
    name: "Jitsi Meet",
    tagline: "Drop-in group video conferencing.",
    category: "Media",
    emoji: "🎥",
    url: "https://meet.jit.si/marcade_$matrix_room_id",
    type: "jitsi",
  },
  {
    id: "etherpad",
    name: "Etherpad",
    tagline: "Real-time collaborative text document.",
    category: "Collaboration",
    emoji: "📝",
    url: "https://pad.riseup.net/p/marcade-$matrix_room_id",
    type: "m.etherpad",
  },
  {
    id: "expenses",
    name: "Expenses",
    tagline: "Split shared expenses, stored end-to-end encrypted in the room.",
    category: "Productivity",
    emoji: "🧾",
    url: "https://expenses.marcade.datanauten.de/#/?widgetId=$matrix_widget_id&userId=$matrix_user_id&roomId=$matrix_room_id&baseUrl=$org.matrix.msc4039.matrix_base_url&deviceId=$org.matrix.msc3819.matrix_device_id",
    type: "m.custom",
    note: "Community widget (codeberg.org/matrix-community) — self-hosted at expenses.marcade.datanauten.de; no upstream license.",
  },
  {
    id: "custom",
    name: "Custom URL",
    tagline: "Load any widget by pasting its URL.",
    category: "Utility",
    emoji: "🔧",
    url: "",
    type: "m.custom",
    custom: true,
  },
];

// ---------------------------------------------------------------------------
// Live catalog from marcade.store (Phase 3).
//
// The store publishes catalog.json + hosts each widget bundle at
// /apps/<id>/latest/. We fetch it at runtime and turn the *hosted* entries into
// installable WidgetApps with real URLs, replacing the static fallbacks above
// (same ids). On any failure the static CATALOG is used unchanged.
// ---------------------------------------------------------------------------

export const STORE_CATALOG_URL = "https://marcade.store/catalog.json";

interface StoreCatalogEntry {
  id: string;
  name: string;
  summary?: string;
  version?: string;
  trust_level?: string;
  hosted?: boolean;
  backend_required?: boolean;
  /** Absolute URL of the hosted bundle, e.g. https://marcade.store/apps/<id>/latest/. */
  app_url?: string;
  /** The listing's /addwidget URL: the pinned bundle plus the widget's own ?/# template, if any. */
  add_widget_url?: string;
}

interface StoreCatalog {
  generated?: string;
  widgets?: StoreCatalogEntry[];
}

/** Presentation defaults per known store id; fallback for anything else. */
const STORE_META: Record<string, { emoji: string; category: WidgetCategory }> = {
  "net.nordeck.neoboard": { emoji: "🎨", category: "Collaboration" },
  "net.nordeck.poll": { emoji: "📊", category: "Productivity" },
  "net.nordeck.barcamp": { emoji: "🗂️", category: "Productivity" },
  "de.dtn10.matrix-search": { emoji: "🔎", category: "Utility" },
  "io.element.call": { emoji: "📞", category: "Media" },
  // Marcade room games (marcade.store entries de.minagawa.<game>)
  "de.minagawa.honk-hilde": { emoji: "🚚", category: "Games" },
  "de.minagawa.pollys-secret-word": { emoji: "🦜", category: "Games" },
  "de.minagawa.bandit-broth": { emoji: "🦝", category: "Games" },
  "de.minagawa.flump-valley": { emoji: "⛄", category: "Games" },
  "de.minagawa.kosmo-kiosk": { emoji: "🪐", category: "Games" },
  "de.minagawa.lock-and-croak": { emoji: "🐸", category: "Games" },
};

/**
 * The query/fragment template a store entry asks for (`widget.add_url_suffix`
 * in its metadata, e.g. Element Call's `#?roomId=…`), or "" for none.
 */
export function storeUrlSuffix(addWidgetUrl: string | undefined): string {
  const i = addWidgetUrl?.search(/[?#]/) ?? -1;
  return i >= 0 ? addWidgetUrl!.slice(i) : "";
}


/**
 * Ensure a widget URL carries the toolkit's parameter template. Deep-links and
 * the quick-load form accept a bare hosted-bundle URL (e.g.
 * `https://marcade.store/apps/net.nordeck.neoboard/latest/`); without the
 * `$matrix_*` template the resolved iframe URL lacks user/room/device params and
 * the matrix-widget-toolkit rejects it ("Wrong widget registration"). This
 * appends the SAME template `storeEntryToApp` gives Apps-tab installs, so a plain
 * link registers correctly. A URL that already has a query, a hash, or `$`
 * placeholders is assumed complete and returned untouched.
 */
export function ensureWidgetTemplate(rawUrl: string): string {
  if (!rawUrl) return rawUrl;
  if (rawUrl.includes("$") || rawUrl.includes("?") || rawUrl.includes("#")) return rawUrl;
  const base = rawUrl.endsWith("/") ? rawUrl : `${rawUrl}/`;
  return base + STORE_URL_TEMPLATE;
}

function storeEntryToApp(e: StoreCatalogEntry): WidgetApp | null {
  if (!e.hosted || !e.app_url) return null; // only installable, self-contained bundles
  const meta = STORE_META[e.id] ?? { emoji: "🧩", category: "Collaboration" as WidgetCategory };
  const notes: string[] = [];
  if (e.trust_level && e.trust_level !== "verified") notes.push(`${e.trust_level} widget`);
  if (e.backend_required) notes.push("needs a backend");
  return {
    id: e.id,
    name: e.name,
    tagline: e.summary ?? "",
    category: meta.category,
    emoji: meta.emoji,
    url: e.app_url.replace(/\/+$/, "/") + (storeUrlSuffix(e.add_widget_url) || STORE_URL_TEMPLATE),
    type: "m.custom",
    note: notes.length ? `From marcade.store — ${notes.join(", ")}.` : "Hosted on marcade.store.",
  };
}

/**
 * Fetch the live store catalog and return installable WidgetApps, or [] on any
 * failure (network, non-200, bad shape) so callers can fall back to `CATALOG`.
 */
export async function fetchStoreCatalog(signal?: AbortSignal): Promise<WidgetApp[]> {
  try {
    const res = await fetch(STORE_CATALOG_URL, { signal });
    if (!res.ok) return [];
    const data = (await res.json()) as StoreCatalog;
    return (data.widgets ?? [])
      .map(storeEntryToApp)
      .filter((a): a is WidgetApp => a !== null);
  } catch {
    return [];
  }
}

/**
 * Merge the live store apps with the static curated list: hosted store widgets
 * first, then the static entries the store does not list (Jitsi, Etherpad,
 * Expenses, Custom URL). Static entries for store apps share the store id, so
 * the live entry (current name, summary, URL template) replaces them.
 */
export function mergeCatalog(store: WidgetApp[]): WidgetApp[] {
  if (store.length === 0) return CATALOG;
  const storeIds = new Set(store.map((a) => a.id));
  return [...store, ...CATALOG.filter((a) => !storeIds.has(a.id))];
}

/**
 * What identifies a widget/catalog URL's app: its origin, or for a bundle under
 * `/apps/<id>/` (marcade.store hosts many apps on one origin) origin plus that
 * path. Null when it isn't an absolute https URL.
 */
export function appBaseOf(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return null;
    const app = /^\/apps\/[^/]+\//.exec(u.pathname);
    return app ? u.origin + app[0] : u.origin;
  } catch {
    return null;
  }
}

/**
 * Best-effort match of a room widget to a catalog app — by origin of its URL
 * (templates keep their origin), else by the widget event `type`. Lets the
 * Rooms tab show the app's emoji and name instead of a generic glyph when the
 * widget ships no avatar and its host no favicon.
 */
const GENERIC_WIDGET_TYPES = new Set(["m.custom", "customwidget", "m.jitsi", ""]);

export function catalogAppForWidget(w: { rawUrl: string; type?: string }): WidgetApp | undefined {
  const base = appBaseOf(w.rawUrl);
  if (base) {
    const byBase = CATALOG.find((a) => !a.custom && appBaseOf(a.url) === base);
    if (byBase) return byBase;
  }
  // Generic types ("m.custom", "customwidget") identify nothing — only a
  // widget-specific type (e.g. "net.nordeck.whiteboard") is evidence.
  if (w.type && !GENERIC_WIDGET_TYPES.has(w.type)) {
    return CATALOG.find((a) => a.type === w.type && !a.custom);
  }
  return undefined;
}
