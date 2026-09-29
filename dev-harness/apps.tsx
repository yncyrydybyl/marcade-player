import { createRoot } from "react-dom/client";
import { AppsTab } from "../src/tabs/AppsTab";
const session = { baseUrl: "https://hs.invalid", userId: "@me:x", deviceId: "D", getToken: async () => "t", refresh: async () => {} } as any;
createRoot(document.getElementById("root")!).render(
  <main className="mc-app"><div className="mc-body" style={{ maxWidth: 960, margin: "0 auto", padding: 16 }}>
    <AppsTab session={session} rooms={[{ id: "!a:x", name: "Design sync", widgets: [] }]} onAdded={() => {}} />
  </div></main>,
);
