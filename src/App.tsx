/**
 * Marcade app shell (Step 0). The real flow — QR login (Step 2), room-driven
 * widget discovery (Step 3), and the widget iframe + pump (Step 4) — is wired in
 * as those steps land. For now this renders the entry state and surfaces whether
 * the rust-sdk WASM bindings are present.
 */
import { useEffect, useState } from "react";
import { loadFfi } from "./matrix/ffi";
import { buildClient, restoreFromToken, startQrLogin, type QrPhase } from "./matrix/login";

const HOMESERVER = "https://synapse.ess.localhost";

export function App() {
  const [bindings, setBindings] = useState<"loading" | "ready" | "missing">("loading");
  const [error, setError] = useState<string>("");
  const [phase, setPhase] = useState<QrPhase | "">("");
  const [qrReady, setQrReady] = useState(false);
  const [session, setSession] = useState<string>("");

  // TEST-ONLY restore path (ADR 0008 keeps production QR-only): ?restore with
  // token/user/device in the URL fragment lets the M1 E2E obtain a session.
  useEffect(() => {
    if (bindings !== "ready") return;
    const p = new URLSearchParams(window.location.hash.slice(1));
    if (!p.get("restore")) return;
    restoreFromToken({
      accessToken: p.get("token") ?? "",
      userId: p.get("user") ?? "",
      deviceId: p.get("device") ?? "",
      homeserverUrl: HOMESERVER,
    }).then(
      async (client) => setSession(String(await client.userId?.() ?? p.get("user"))),
      (e) => setError(String((e as Error)?.stack ?? e)),
    );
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
        { onPhase: setPhase, onQrReady: () => setQrReady(true) },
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
          {qrReady && <span data-testid="qr-ready"> — QR ready, scan with an existing device</span>}
        </p>
      )}
      {session && (
        <p>
          session restored: <strong data-testid="session-user">{session}</strong>
        </p>
      )}
      {error && (
        <pre data-testid="bindings-error" style={{ whiteSpace: "pre-wrap", fontSize: 12, color: "crimson" }}>
          {error}
        </pre>
      )}
    </main>
  );
}
