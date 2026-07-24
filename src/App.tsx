/**
 * Marcade app shell (Step 0). The real flow — QR login (Step 2), room-driven
 * widget discovery (Step 3), and the widget iframe + pump (Step 4) — is wired in
 * as those steps land. For now this renders the entry state and surfaces whether
 * the rust-sdk WASM bindings are present.
 */
import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { loadFfi, type Ffi, type RoomInterface } from "./matrix/ffi";
import { buildClient, restoreFromToken, startQrLogin, type QrPhase } from "./matrix/login";
import { getRoomWhenReady, startSync } from "./matrix/room";
import { resolveWidgetUrl } from "./widget/template";
import { RoomWidget } from "./widget/RoomWidget";

const HOMESERVER = "https://synapse.ess.localhost";

export function App() {
  const [bindings, setBindings] = useState<"loading" | "ready" | "missing">("loading");
  const [error, setError] = useState<string>("");
  const [phase, setPhase] = useState<QrPhase | "">("");
  const [qrImage, setQrImage] = useState<string>("");
  const [checkCode, setCheckCode] = useState<number | null>(null);
  const [session, setSession] = useState<string>("");
  const [widget, setWidget] = useState<{ ffi: Ffi; room: RoomInterface; widgetId: string; url: string } | null>(null);

  // TEST-ONLY restore path (ADR 0008 keeps production QR-only): ?restore with
  // token/user/device in the URL fragment lets the M1 E2E obtain a session, and
  // optional roomId+widgetUrl renders a widget in that room through the driver.
  useEffect(() => {
    if (bindings !== "ready") return;
    const p = new URLSearchParams(window.location.hash.slice(1));
    if (!p.get("restore")) return;
    (async () => {
      const userId = p.get("user") ?? "";
      const deviceId = p.get("device") ?? "";
      const client = await restoreFromToken({
        accessToken: p.get("token") ?? "",
        userId,
        deviceId,
        homeserverUrl: HOMESERVER,
      });
      setSession(String((await client.userId?.()) ?? userId));

      const roomId = p.get("roomId");
      const widgetUrl = p.get("widgetUrl");
      if (roomId && widgetUrl) {
        const ffi = await loadFfi();
        await startSync(client);
        const room = await getRoomWhenReady(client, roomId);
        const widgetId = "m1-widget";
        const resolved = resolveWidgetUrl(widgetUrl, {
          widgetId,
          userId,
          roomId,
          deviceId,
          baseUrl: HOMESERVER,
        });
        // Tell the widget our origin so it can target postMessage (parentUrl is
        // the standard mechanism; matrix-widget-api takes clientOrigin from it).
        const url = `${resolved}&parentUrl=${encodeURIComponent(window.location.href)}`;
        setWidget({ ffi, room, widgetId, url });
      }
    })().catch((e) => setError(String((e as Error)?.stack ?? e)));
  }, [bindings]);

  const login = async () => {
    setError("");
    try {
      const client = await buildClient(HOMESERVER);
      await startQrLogin(
        client,
        {
          clientName: "Marcade",
          redirectUri: `${window.location.origin}/callback`,
          clientUri: window.location.origin,
        },
        {
          onPhase: setPhase,
          onCheckCode: setCheckCode,
          onQrReady: async (bytes) => {
            // Render the QR payload bytes (byte mode) as a scannable image.
            const dataUrl = await QRCode.toDataURL([{ data: bytes, mode: "byte" }], {
              errorCorrectionLevel: "M",
              margin: 2,
              width: 320,
            });
            setQrImage(dataUrl);
          },
        },
      );
    } catch (e) {
      setError(String((e as Error)?.stack ?? e));
    }
  };

  useEffect(() => {
    loadFfi().then(
      () => setBindings("ready"),
      (e) => {
        setBindings("missing");
        setError(String(e?.stack ?? e));
        // eslint-disable-next-line no-console
        console.error("loadFfi failed:", e);
      },
    );
  }, []);

  return (
    <main style={{ fontFamily: "system-ui, sans-serif", padding: "2rem", maxWidth: 640 }}>
      <h1>Marcade</h1>
      <p>Standalone Matrix widget player — fallback for clients without widget support.</p>
      <p>
        rust-sdk WASM bindings:{" "}
        <strong data-testid="bindings-status">
          {bindings === "loading" ? "checking…" : bindings === "ready" ? "ready" : "not built yet (Step 1)"}
        </strong>
      </p>
      {bindings === "ready" && (
        <p>
          <button type="button" data-testid="qr-login" onClick={login}>
            Log in with QR code
          </button>{" "}
          <span data-testid="qr-phase">{phase}</span>
          {qrImage && <span data-testid="qr-ready"> — scan with Element X on your phone</span>}
        </p>
      )}
      {qrImage && (
        <div>
          <img data-testid="qr-image" src={qrImage} alt="Login QR code" width={320} height={320} />
          {checkCode !== null && (
            <p>
              Confirm this code on your phone:{" "}
              <strong data-testid="check-code">{checkCode}</strong>
            </p>
          )}
        </div>
      )}
      {session && (
        <p>
          session restored: <strong data-testid="session-user">{session}</strong>
        </p>
      )}
      {widget && (
        <RoomWidget ffi={widget.ffi} room={widget.room} widgetId={widget.widgetId} resolvedUrl={widget.url} />
      )}
      {error && (
        <pre data-testid="bindings-error" style={{ whiteSpace: "pre-wrap", fontSize: 12, color: "crimson" }}>
          {error}
        </pre>
      )}
    </main>
  );
}
