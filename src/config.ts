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
 * the real homeserver (and ops can retarget it) instead of a dev cluster. On top
 * of that, the user can pick a different homeserver on the login card; that
 * choice is remembered per browser (getHomeserver / setHomeserver).
 */
declare global {
  interface Window {
    MARCADE_HOMESERVER?: string;
  }
}

const buildDefault = (import.meta as unknown as { env?: Record<string, string> }).env
  ?.VITE_HOMESERVER;

/**
 * The deployment's DEFAULT homeserver — what the login card offers before the
 * user picks one. It is only a default: the login card lets the user enter any
 * homeserver (see getHomeserver), and after login the client's own homeserver is
 * authoritative. Nothing about the QR handshake works without SOME homeserver,
 * because the MSC4108 rendezvous session is created there before anybody scans.
 */
export const HOMESERVER: string =
  (typeof window !== "undefined" && window.MARCADE_HOMESERVER) ||
  buildDefault ||
  "https://matrix.datanauten.de";

/** localStorage key for the user's chosen homeserver (per browser). */
const HOMESERVER_KEY = "marcade.homeserver.v1";

/**
 * Turn what a user types into a homeserver base URL: trims, defaults to https,
 * drops a trailing slash and any path. Returns "" for empty/garbage input.
 * A bare server name ("matrix.example.org") becomes "https://matrix.example.org";
 * no .well-known discovery is done — the URL must be the client API base.
 */
export function normalizeHomeserver(input: string): string {
  const raw = (input ?? "").trim();
  if (!raw) return "";
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== "https:" && u.protocol !== "http:") return "";
    if (!u.hostname) return "";
    return `${u.protocol}//${u.host}`;
  } catch {
    return "";
  }
}

/**
 * What the user last typed into the homeserver field (a server name, API host
 * or URL — see matrix/wellKnown.ts for how it is resolved), or "" if they never
 * picked one. The login card shows the default as a placeholder, not as text
 * to type into.
 */
export function getSavedHomeserver(): string {
  try {
    return localStorage.getItem(HOMESERVER_KEY)?.trim() ?? "";
  } catch {
    return ""; // storage unavailable
  }
}

/** The user's homeserver choice ({@link getSavedHomeserver}), else the default. */
export function getHomeserver(): string {
  return getSavedHomeserver() || HOMESERVER;
}

/** The default homeserver as the login card's placeholder: no scheme, no slash. */
export const HOMESERVER_PLACEHOLDER: string = HOMESERVER.replace(/^https:\/\//i, "").replace(/\/+$/, "");

/** Remember the user's homeserver input; choosing the default forgets it. */
export function setHomeserver(input: string): void {
  const v = (input ?? "").trim();
  try {
    if (!v || v === HOMESERVER) localStorage.removeItem(HOMESERVER_KEY);
    else localStorage.setItem(HOMESERVER_KEY, v);
  } catch {
    /* ignore */
  }
}

/** A live client's homeserver (no trailing slash), or `fallback` if unknown. */
export function clientHomeserver(client: any, fallback: string): string {
  try {
    const hs = client?.homeserver?.();
    if (typeof hs === "string" && hs) return hs.replace(/\/+$/, "");
  } catch {
    /* not a client */
  }
  return fallback;
}
