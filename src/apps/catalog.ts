/**
 * Curated widget catalog (Apps tab). A small, hand-picked starter set drawn from
 * the Matrix widget ecosystem survey (see matrix-widgets/OVERVIEW.md). Each entry
 * is a widget the user can drop into a room; `url` is a widget-spec template
 * ($matrix_room_id etc., resolved via widget/template.ts) or "" for a custom URL
 * the user pastes when adding. `note` flags anything that needs its own hosting.
 */

export type WidgetCategory = "Collaboration" | "Productivity" | "Media" | "Utility";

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

export const CATALOG: WidgetApp[] = [
  {
    id: "neoboard",
    name: "NeoBoard",
    tagline: "Collaborative whiteboard, state stored in the room.",
    category: "Collaboration",
    emoji: "🎨",
    url: "https://neoboard.example/#/?theme=$org.matrix.msc2873.client_theme",
    type: "m.custom",
    license: "Apache-2.0",
    note: "Nordeck widget — needs self-hosting.",
  },
  {
    id: "poll",
    name: "Poll",
    tagline: "Run polls and votes, results as room state.",
    category: "Productivity",
    emoji: "📊",
    url: "https://poll.example/#/?theme=$org.matrix.msc2873.client_theme",
    type: "m.custom",
    license: "Apache-2.0",
    note: "Nordeck matrix-poll — needs self-hosting.",
  },
  {
    id: "barcamp",
    name: "BarCamp",
    tagline: "Organize session boards for un-conferences.",
    category: "Productivity",
    emoji: "🗂️",
    url: "https://barcamp.example/#/?theme=$org.matrix.msc2873.client_theme",
    type: "m.custom",
    license: "Apache-2.0",
    note: "Nordeck matrix-barcamp — needs self-hosting.",
  },
  {
    id: "neodatefix",
    name: "NeoDateFix",
    tagline: "Schedule meetings and breakout sessions.",
    category: "Productivity",
    emoji: "📅",
    url: "https://meetings.example/#/?theme=$org.matrix.msc2873.client_theme",
    type: "m.custom",
    license: "Apache-2.0",
    note: "Nordeck matrix-meetings — needs its bot backend.",
  },
  {
    id: "elementcall",
    name: "Element Call",
    tagline: "Native Matrix video calls (MatrixRTC).",
    category: "Media",
    emoji: "📞",
    url: "https://call.element.io/room#?roomId=$matrix_room_id&userId=$matrix_user_id",
    type: "m.jitsi",
    license: "AGPL-3.0",
    note: "Needs a LiveKit SFU + focus discovery.",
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
    id: "grafana",
    name: "Grafana",
    tagline: "Live metrics and dashboards in a room.",
    category: "Utility",
    emoji: "📈",
    url: "https://grafana.example/d/home?kiosk",
    type: "m.custom",
    note: "Point at your own Grafana instance.",
  },
  {
    id: "whiteboard",
    name: "Spacedeck",
    tagline: "Freeform sticky-note & sketch board.",
    category: "Collaboration",
    emoji: "✏️",
    url: "https://spacedeck.example/spaces/$matrix_room_id",
    type: "m.custom",
    note: "Self-hosted Spacedeck instance.",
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
