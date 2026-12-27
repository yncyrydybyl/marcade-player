// Visual harness for the v2 workspace: fake rooms, no session. Pick the screen with ?view=home|app|picker|share|guest.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { V2Workspace } from "../src/v2/V2Workspace";
import { RoomPicker, ShareDialog } from "../src/v2/ui";
import type { Route } from "../src/v2/routes";
import { PlayJoin } from "../src/v2/guest/PlayJoin";
import "../src/App.css";

const S = "https://marcade.store/apps/";
const w = (id: string, url: string) => ({ widgetId: id, rawUrl: url, waitForIframeLoad: true });
const rooms = [
  { id: "!a:x", name: "Design sync", widgets: [w("1", `${S}net.nordeck.neoboard/latest/`), w("2", `${S}de.minagawa.fingertips/latest/`)] },
  { id: "!b:x", name: "Class 7b", widgets: [w("3", `${S}net.nordeck.neoboard/latest/`), w("4", `${S}net.nordeck.poll/latest/`)] },
  { id: "!c:x", name: "Family", widgets: [w("5", "https://pad.example.org/p/x")] },
  ...Array.from({ length: 40 }, (_, i) => ({ id: `!r${i}:x`, name: `Room ${i + 1}`, widgets: [] })),
];
const view = new URLSearchParams(location.search).get("view") ?? "home";

function H() {
  const [route, setRoute] = useState<Route>(
    view === "app" ? { kind: "app", appId: "de.minagawa.fingertips" } : { kind: "home" },
  );
  return (
    <main className="mc-app">
      <div className="mc-body">
        {view !== "guest" && (
        <V2Workspace
          route={route}
          navigate={setRoute}
          session={null}
          rooms={rooms}
          roomsLoading={false}
          roomsProgress={{ total: 43, loaded: 43 }}
          openWidget={async () => {}}
          onAppAdded={() => {}}
        />
        )}
        {view === "guest" && (
          <div className="mc-signin-body">
            <div className="mc-card mc-login">
              <PlayJoin ready busy={false} phase={null} error="" appId="de.minagawa.fingertips" inviter="Yan" onPlay={() => {}} onSignIn={() => {}} />
            </div>
          </div>
        )}
        {view === "picker" && <RoomPicker rooms={rooms} title="Fingertips" onPick={() => {}} onClose={() => {}} />}
        {view === "share" && (
          <ShareDialog url="https://next.marcade.app/r/%21a%3Ax/2" title="Fingertips" onClose={() => {}} />
        )}
      </div>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<H />);
