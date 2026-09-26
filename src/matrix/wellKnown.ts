/**
 * Homeserver discovery for the login card (Matrix spec §"Server discovery").
 *
 * The user types a server name ("blackpony.club"), an API host
 * ("matrix.blackpony.club") or a full URL. We:
 *   1. normalize it to an origin (https by default);
 *   2. GET `<origin>/.well-known/matrix/client` — a 200 with a valid
 *      `m.homeserver.base_url` wins (server names resolve this way);
 *   3. otherwise (404, 5xx, CORS/network failure, garbage body) treat the origin
 *      itself as the client API base ("direct");
 *   4. confirm the result answers `GET /_matrix/client/versions`, so a typo
 *      fails here with a clear message instead of deep inside the SDK.
 *
 * Everything goes through plain `fetch` (both endpoints must be CORS-open per
 * spec), independent of the rust-sdk, so it is cheap to run on blur.
 */
import { normalizeHomeserver } from "../config";

export interface DiscoveredHomeserver {
  /** Client API base URL, no trailing slash. */
  baseUrl: string;
  /** How it was found. */
  via: "well-known" | "direct";
}

export class HomeserverDiscoveryError extends Error {
  constructor(message: string, readonly input: string) {
    super(message);
    this.name = "HomeserverDiscoveryError";
  }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const TIMEOUT_MS = 8000;

async function fetchWithTimeout(fetchFn: FetchLike, url: string): Promise<Response> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try {
    return await fetchFn(url, { signal: ac.signal, cache: "no-store" });
  } finally {
    clearTimeout(timer);
  }
}

/** `m.homeserver.base_url` from a well-known body, normalized, or "" if unusable. */
function baseUrlFromWellKnown(body: unknown): string {
  const raw = (body as { "m.homeserver"?: { base_url?: unknown } })?.["m.homeserver"]?.base_url;
  return typeof raw === "string" ? normalizeHomeserver(raw) : "";
}

async function isMatrixApi(fetchFn: FetchLike, baseUrl: string): Promise<boolean> {
  try {
    const res = await fetchWithTimeout(fetchFn, `${baseUrl}/_matrix/client/versions`);
    if (!res.ok) return false;
    const json = (await res.json()) as { versions?: unknown };
    return Array.isArray(json?.versions);
  } catch {
    return false;
  }
}

/**
 * Resolve user input to a client API base URL. Rejects with
 * {@link HomeserverDiscoveryError} when nothing usable is found.
 */
export async function discoverHomeserver(
  input: string,
  fetchFn: FetchLike = (u, i) => fetch(u, i),
): Promise<DiscoveredHomeserver> {
  const origin = normalizeHomeserver(input);
  if (!origin) throw new HomeserverDiscoveryError("Enter a homeserver, e.g. matrix.example.org.", input);

  let wellKnown = "";
  try {
    const res = await fetchWithTimeout(fetchFn, `${origin}/.well-known/matrix/client`);
    if (res.ok) wellKnown = baseUrlFromWellKnown(await res.json());
  } catch {
    /* no well-known reachable from the browser — fall through to direct */
  }

  if (wellKnown && (await isMatrixApi(fetchFn, wellKnown))) {
    return { baseUrl: wellKnown, via: "well-known" };
  }
  if (await isMatrixApi(fetchFn, origin)) {
    return { baseUrl: origin, via: "direct" };
  }
  throw new HomeserverDiscoveryError(
    wellKnown
      ? `${origin} points to ${wellKnown}, but that is not answering as a Matrix homeserver.`
      : `Couldn’t find a Matrix homeserver at ${origin}.`,
    input,
  );
}
