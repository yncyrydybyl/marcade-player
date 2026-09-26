/**
 * Minimal Matrix widget that exercises the driver in an encrypted room (M1).
 * It negotiates the capability to send + receive m.room.message, sends a
 * message through the host driver, and displays the resulting event id. If this
 * round-trips, the rust-sdk driver + Marcade's clean-room pump correctly bridged
 * a widget capability into an *encrypted* room. Uses matrix-widget-api (the same
 * lib real widgets like expenses/Nordeck use).
 */
import { WidgetApi, MatrixCapabilities } from "matrix-widget-api";

// Merge query + hash params. The embedding client (Element or the Marcade
// Player) appends host params like `widgetId` + `parentUrl` to the QUERY string,
// while widget-specific config may arrive in the hash. The old `hash || search`
// read only one source: a hash present for config masked the query's
// `parentUrl`, leaving `clientOrigin` null so postMessage was untargeted and
// `sendRoomEvent` hung. Merge both — query as the base, hash overlaid.
const params = new URLSearchParams(window.location.search);
for (const [k, v] of new URLSearchParams(window.location.hash.slice(1))) {
  params.set(k, v);
}
const widgetId = params.get("widgetId") ?? "test";
const status = (msg: string) => {
  document.getElementById("status")!.textContent = msg;
};

// Derive the client (parent) origin from parentUrl so postMessage is targeted.
let clientOrigin: string | null = null;
try {
  const parentUrl = params.get("parentUrl");
  if (parentUrl) clientOrigin = new URL(parentUrl).origin;
} catch {
  /* ignore */
}

const api = new WidgetApi(widgetId, clientOrigin);

// Request capability to send and receive m.room.message events.
api.requestCapabilityToSendEvent("m.room.message");
api.requestCapabilityToReceiveEvent("m.room.message");
api.requestCapability(MatrixCapabilities.AlwaysOnScreen);

api.on("ready", async () => {
  status("ready");
  try {
    const res = await api.sendRoomEvent("m.room.message", {
      msgtype: "m.text",
      body: "hello from marcade test widget",
    });
    status(`sent:${(res as { event_id?: string }).event_id ?? "ok"}`);
  } catch (e) {
    status(`error:${String(e)}`);
  }
});

api.start();
// Signal we're loaded + listening. Marcade no longer waits for this (it starts
// negotiating on the widget's first message — see driver.ts), but the rust
// machine still acks it, and other hosts may gate on it.
void api.sendContentLoaded();
