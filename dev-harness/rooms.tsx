import { createRoot } from "react-dom/client";
import { RoomsTab } from "../src/tabs/RoomsTab";
import type { RoomSummary } from "../src/matrix/api";
const svg = (bg: string, t: string) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" rx="14" fill="${bg}"/><text x="32" y="42" font-size="30" text-anchor="middle" fill="#fff" font-family="sans-serif">${t}</text></svg>`)}`;
const w = (id: string, name: string, url: string, avatar?: string) => ({ widgetId: id, rawUrl: url, name, type: "m.custom", waitForIframeLoad: true, avatarUrl: avatar, data: {} });
const rooms: RoomSummary[] = [
  { id: "!a:x", name: "Design sync", avatarUrl: "mxc://x/room-a", widgets: [w("nb", "NeoBoard", "https://neoboard.example/#/", "mxc://x/neo"), w("poll", "Poll", "https://poll.example/")] },
  { id: "!b:x", name: "Marcade dev", widgets: [w("exp", "Expenses", "https://expenses.marcade.datanauten.de/#/")] },
  { id: "!c:x", avatarUrl: "mxc://x/room-c", name: "Barcamp 2026 planning committee with a very long room name", widgets: [w("bc", "BarCamp", "https://barcamp.example/"), w("kb", "Kanban", "https://kanban.example/"), w("nb2", "Whiteboard", "https://neoboard.example/#/")] },
  { id: "!d:x", name: "Family", widgets: [] },
  { id: "!e:x", name: "Matrix-Stammtisch Aachen", widgets: [] },
  { id: "!f:x", name: "KI/AI/ML Discussions", widgets: [] },
];
// Fake authenticated media: any thumbnail fetch returns a generated SVG tile.
const realFetch = window.fetch.bind(window);
window.fetch = async (input: any, init?: any) => {
  const u = String(input);
  if (u.includes("/_matrix/client/v1/media/thumbnail/")) {
    const id = u.split("/thumbnail/")[1].split("?")[0];
    const colors: Record<string, string> = { "x/neo": "#0ea5e9", "x/room-a": "#f59e0b", "x/room-c": "#10b981" };
    const body = decodeURIComponent(svg(colors[id] ?? "#6366f1", id.split("/")[1][0].toUpperCase()).replace("data:image/svg+xml;utf8,", ""));
    return new Response(new Blob([body], { type: "image/svg+xml" }), { status: 200 });
  }
  return realFetch(input, init);
};
createRoot(document.getElementById("root")!).render(
  <main className="mc-app"><div className="mc-body" style={{ maxWidth: 760, margin: "0 auto", padding: 16 }}>
    <RoomsTab rooms={rooms} loading={false} total={rooms.length} loaded={rooms.length} homeserver="https://hs.invalid" getToken={async () => "tok"} onRefresh={() => {}} onOpen={(r, x) => console.log("open", r, x.widgetId)} />
  </div></main>,
);
