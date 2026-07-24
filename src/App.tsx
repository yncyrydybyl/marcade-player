/**
 * Marcade app shell (Step 0). The real flow — QR login (Step 2), room-driven
 * widget discovery (Step 3), and the widget iframe + pump (Step 4) — is wired in
 * as those steps land. For now this renders the entry state and surfaces whether
 * the rust-sdk WASM bindings are present.
 */
import { useEffect, useState } from "react";
import { loadFfi } from "./matrix/ffi";

export function App() {
  const [bindings, setBindings] = useState<"loading" | "ready" | "missing">("loading");
  const [error, setError] = useState<string>("");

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
      {error && (
        <pre data-testid="bindings-error" style={{ whiteSpace: "pre-wrap", fontSize: 12, color: "crimson" }}>
          {error}
        </pre>
      )}
    </main>
  );
}
