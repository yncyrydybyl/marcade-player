/**
 * Runtime/build configuration for Marcade.
 *
 * The target Matrix homeserver is resolved with this precedence:
 *   1. `window.MARCADE_HOMESERVER` — a runtime override injected by `/config.js`
 *      (served from the image, overridable via a ConfigMap in the deployment
 *      WITHOUT rebuilding — see deploy/helm/marcade).
 *   2. `VITE_HOMESERVER` — a build-time default baked into the bundle.
 *   3. The public Datanauten homeserver as the final fallback.
 *
 * This replaces the former hardcoded const so the public deployment can point at
 * the real homeserver (and ops can retarget it) instead of a dev cluster.
 */
declare global {
  interface Window {
    MARCADE_HOMESERVER?: string;
  }
}

const buildDefault = (import.meta as unknown as { env?: Record<string, string> }).env
  ?.VITE_HOMESERVER;

export const HOMESERVER: string =
  (typeof window !== "undefined" && window.MARCADE_HOMESERVER) ||
  buildDefault ||
  "https://matrix.datanauten.de";
