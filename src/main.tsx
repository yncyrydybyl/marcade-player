import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";

// Marcade 2.0 runs beside v1 (ADR 0025): same bundle, chosen by host name
// (next.*) or, for local development, VITE_MARCADE_V2=1.
const v2 = import.meta.env.VITE_MARCADE_V2 === "1" || window.location.hostname.startsWith("next.");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App variant={v2 ? "v2" : "v1"} />
  </StrictMode>,
);
