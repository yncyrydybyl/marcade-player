/**
 * Minimal Matrix widget that exercises the driver in an encrypted room (M1).
 * It negotiates the capability to send + receive m.room.message, sends a
 * message through the host driver, and displays the resulting event id. If this
 * round-trips, the rust-sdk driver + Marcade's clean-room pump correctly bridged
 * a widget capability into an *encrypted* room. Uses matrix-widget-api (the same
 * lib real widgets like expenses/Nordeck use).
 *
 * It also exercises MSC2974 capability RENEGOTIATION on demand: the button asks
 * for an event type that was not part of the handshake and then tries to send
 * it. That is the shape NeoBoard uses when a feature is switched on mid-session,
 * and it is only reachable because the host advertises `org.matrix.msc2974`
 * (matrix-widget-api refuses a late `requestCapability` otherwise).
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

/** An event type deliberately absent from the handshake above. */
const EXTRA_EVENT = "net.nordeck.marcade.extra";
const extraStatus = (msg: string) => {
  document.getElementById("extra")!.textContent = msg;
};

document.getElementById("request-extra")!.addEventListener("click", async () => {
  try {
    extraStatus("requesting");
    // Throws unless the host advertised MSC2974 — which is the point.
    api.requestCapabilityToSendEvent(EXTRA_EVENT);
    await api.updateRequestedCapabilities();
    // The host may reload us here (it has to, the first time it grants
    // something new); if it does, this line never runs. On a later attempt the
    // grant is already in place and the send goes through.
    const res = await api.sendRoomEvent(EXTRA_EVENT, { marcade: "renegotiated" });
    extraStatus(`sent:${(res as { event_id?: string }).event_id ?? "ok"}`);
  } catch (e) {
    extraStatus(`error:${String(e)}`);
  }
});

api.start();
// Signal we're loaded + listening. Marcade no longer waits for this (it starts
// negotiating on the widget's first message — see driver.ts), but the rust
// machine still acks it, and other hosts may gate on it.
void api.sendContentLoaded();
