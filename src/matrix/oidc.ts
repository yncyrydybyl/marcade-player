/**
 * SSO / OIDC login against MAS (Phase 2 P2b) — an alternative to QR login
 * (ADR 0008). Uses the rust-sdk OAuth 2.0 Authorization Code flow exposed by the
 * 0.17 matrix-sdk-ffi:
 *
 *   client.urlForOauth(config, prompt?, loginHint?, deviceId?, scopes?)
 *       → OAuthAuthorizationData { loginUrl(): string }
 *   client.loginWithOauthCallback(callbackUrl)   // completes the flow
 *   client.abortOauthAuth(authorizationData)     // cancels an in-flight flow
 *
 * MAS on matrix.datanauten.de advertises OIDC via MSC2965
 * (`.well-known/matrix/client` → `org.matrix.msc2965.authentication`,
 * issuer `https://matrix.datanauten.de/auth/`); the rust-sdk discovers this from
 * the homeserver URL, so no issuer wiring is needed here.
 *
 * ── Why a popup, not a full-page redirect ────────────────────────────────────
 * The PKCE verifier + CSRF state produced by `urlForOauth` live ONLY in memory,
 * inside the live `Client` instance: matrix-sdk stores them in
 * `OAuthAuthData.authorization_data` (a `Mutex<HashMap<state, …>>`), never in the
 * IndexedDB/crypto store, and `finish_login` looks them up there by the `state`
 * query param (returning `InvalidState` if absent). See
 * vendor/rust_modules/.../authentication/oauth/{auth_code_builder,mod}.rs.
 *
 * A classic web full-page redirect to MAS tears down the WASM `Client`, so the
 * verifier is gone by the time we return and `loginWithOauthCallback` would fail
 * deterministically. Therefore the reliable browser-SPA shape is to keep the
 * page (and the `Client`) alive and drive MAS in a popup: the opener holds the
 * live client, the popup returns to `redirectUri` (same origin) and posts its
 * URL back, and the opener completes the flow on that same client.
 * {@link loginWithOidcPopup} is the recommended end-to-end entry; the lower-level
 * {@link startOidcLogin} / {@link completeOidcLogin} let a caller drive it
 * manually (e.g. an in-page iframe), but the SAME client that started the flow
 * MUST complete it.
 */
import { HOMESERVER } from "../config";
import {
  buildClient,
  clearPersistedSession,
  persistSession,
  wipeMatrixStores,
} from "./login";

/**
 * OIDC client metadata (a public client; no secret — static hosting is fine).
 * `staticRegistrations` is left empty so the rust-sdk performs dynamic client
 * registration with MAS (mirrors the QR path in login.ts).
 */
export interface OidcLoginConfig {
  clientName: string;
  /** Same-origin URL MAS redirects back to, e.g. `${origin}/callback`. */
  redirectUri: string;
  clientUri: string;
  logoUri?: string;
  tosUri?: string;
  policyUri?: string;
  /** Homeserver to log in against; defaults to the configured HOMESERVER. */
  homeserverUrl?: string;
}

export interface OidcStartOptions {
  /**
   * Request account registration instead of login (maps to the OAuth `Create`
   * prompt). Default is a plain login (no prompt = sign into an existing MAS
   * account, per the FFI docs).
   */
  register?: boolean;
  /**
   * Pre-fills the MAS login form. For MAS with no upstream IdP this must be an
   * MXID hint in the MSC4198 format `mxid:@user:server` (see FFI docs).
   */
  loginHint?: string;
  /** Reuse an existing device ID (only if this client also holds its keys). */
  deviceId?: string;
  /** Extra OAuth scopes beyond the always-requested API + device scopes. */
  additionalScopes?: string[];
  /** Abort the whole flow (also closes the popup in {@link loginWithOidcPopup}). */
  signal?: AbortSignal;
  /**
   * Progress callback for the setup phases (store wipe → client build → contact
   * homeserver). {@link loginWithOidcPopup} uses it to update the popup text so a
   * hang is visible where it happens. Also mirrored to console.debug.
   */
  onStep?: (step: string) => void;
}

/** Handle for an in-flight OIDC flow: the live client + how to complete/abort it. */
export interface OidcAuthStart {
  /** The live client that produced the URL — it MUST complete the flow. */
  client: any;
  /** Opaque `OAuthAuthorizationData`; pass to {@link abortOidcLogin} to cancel. */
  authorizationData: any;
  /** The MAS authorization URL to open (in a popup / new tab). */
  loginUrl: string;
}

/** postMessage type the callback page sends to the opener with its final URL. */
export const OIDC_POPUP_MESSAGE = "marcade.oidc.callback.v1";

interface OidcPopupMessage {
  type: typeof OIDC_POPUP_MESSAGE;
  url: string;
}

/**
 * Start an OIDC login: build a fresh client and request the MAS authorization
 * URL. Starts from a clean store + cleared session (like the QR path) so a fresh
 * identity does not inherit stale crypto/state. The returned `client` is live
 * and MUST be the one passed to {@link completeOidcLogin} — the PKCE state that
 * completes the flow lives only in this instance (see module header).
 */
export async function startOidcLogin(
  config: OidcLoginConfig,
  opts: OidcStartOptions = {},
): Promise<OidcAuthStart> {
  const step = (s: string) => {
    // eslint-disable-next-line no-console
    console.debug("marcade-sso:", s);
    opts.onStep?.(s);
  };

  // Fresh store for a fresh identity (mirrors login.ts `login`).
  step("Preparing your session…");
  await wipeMatrixStores();
  clearPersistedSession();

  step("Starting the Matrix client…");
  const client = await buildClient(config.homeserverUrl || HOMESERVER);

  const oauthConfiguration = {
    clientName: config.clientName,
    redirectUri: config.redirectUri,
    clientUri: config.clientUri,
    logoUri: config.logoUri,
    tosUri: config.tosUri,
    policyUri: config.policyUri,
    // Required Map<issuerOrHsUrl, client_id>; empty ⇒ dynamic registration.
    staticRegistrations: new Map<string, string>(),
  };

  const prompt = opts.register ? await createRegisterPrompt() : undefined;

  step("Contacting your homeserver…");
  const authorizationData = await client.urlForOauth(
    oauthConfiguration,
    prompt,
    opts.loginHint,
    opts.deviceId,
    opts.additionalScopes,
    opts.signal ? { signal: opts.signal } : undefined,
  );

  step("Opening the sign-in page…");
  const loginUrl: string = authorizationData.loginUrl();
  return { client, authorizationData, loginUrl };
}

/**
 * Complete an OIDC login: hand the callback URL (the full `${redirectUri}?code=…
 * &state=…` MAS returned to, or an `?error=…` one) to the SAME live client that
 * ran {@link startOidcLogin}. On success the session is persisted for
 * reload-survival (G1) and the logged-in client is returned.
 *
 * The device is provisioned WITHOUT cross-signing/backup secrets (unlike QR
 * login) — see {@link OIDC_RECOVERY_NOTE} and hand off to `src/matrix/recovery.ts`.
 */
export async function completeOidcLogin(
  client: any,
  callbackUrl: string,
  signal?: AbortSignal,
): Promise<any> {
  await client.loginWithOauthCallback(callbackUrl, signal ? { signal } : undefined);
  await persistSession(client);
  return client;
}

/**
 * Abort an in-flight OIDC flow (popup closed / user cancelled / error with no
 * usable callback), clearing the in-memory PKCE state for its `state`. Best
 * effort — never throws.
 */
export async function abortOidcLogin(
  client: any,
  authorizationData: any,
): Promise<void> {
  try {
    await client.abortOauthAuth(authorizationData);
  } catch {
    /* nothing actionable if the abort itself fails */
  }
}

/**
 * Recommended end-to-end SSO entry: start the flow, open MAS in a popup, and
 * complete the login on the live client when the popup returns to `redirectUri`.
 * Resolves with the logged-in client. Rejects (and aborts the flow) if the popup
 * is blocked, is closed before finishing, MAS returns an error, or `signal`
 * aborts.
 *
 * The callback page (served at `redirectUri`) must call
 * {@link handleOidcPopupCallback} on load so the popup posts its URL back here.
 */
export async function loginWithOidcPopup(
  config: OidcLoginConfig,
  opts: OidcStartOptions = {},
): Promise<any> {
  // Open the popup NOW, synchronously in the click handler's tick. `window.open`
  // is only allowed while the user gesture is active; `startOidcLogin` below is
  // async (store wipe + client build + dynamic client registration round-trip),
  // and opening the popup after those awaits gets silently blocked by the
  // browser (Firefox/Safari especially) — the "SSO does nothing" symptom. So we
  // open a blank popup up front and navigate it to MAS once the URL is ready.
  const popup = window.open("about:blank", "marcade-oidc-login", "popup,width=520,height=680");
  if (!popup) {
    throw new Error("Couldn’t open the sign-in window — allow pop-ups for this site and try again.");
  }
  setPopupText(popup, "Connecting to your homeserver…");

  let start: OidcAuthStart;
  try {
    // Bound the setup (store wipe + client build + dynamic registration). If it
    // hangs — e.g. a leftover client from an earlier attempt is holding the
    // IndexedDB open so building a fresh store blocks — surface an actionable
    // error instead of leaving the popup stuck on the placeholder forever. The
    // onStep text lands in the popup so a hang is visible where it happens.
    start = await withTimeout(
      startOidcLogin(config, { ...opts, onStep: (s) => setPopupText(popup, s) }),
      OIDC_SETUP_TIMEOUT_MS,
      "Sign-in is taking too long to start. Reload the page and try again.",
    );
  } catch (e) {
    try {
      popup.close();
    } catch {
      /* ignore */
    }
    throw e;
  }

  try {
    const callbackUrl = await runOidcPopup(popup, start.loginUrl, opts.signal);
    if (readOidcError(callbackUrl)) {
      throw new Error(`OIDC login failed: ${readOidcError(callbackUrl)}`);
    }
    return await completeOidcLogin(start.client, callbackUrl, opts.signal);
  } catch (e) {
    await abortOidcLogin(start.client, start.authorizationData);
    throw e;
  }
}

/**
 * Show holding/progress text in the popup while setup runs.
 *
 * NB: set this via the DOM, NOT document.write. `document.write` on the fresh
 * about:blank leaves the parser stream open, and real Firefox/Safari then defer
 * the later `location.href` navigation until the stream closes — so the popup
 * gets stuck showing this placeholder forever and never reaches MAS. Touching
 * the already-parsed about:blank document instead leaves navigation free. The
 * live step text also makes a hang visible: whatever line the popup freezes on
 * is the phase that stalled.
 */
function setPopupText(popup: Window, text: string): void {
  try {
    const doc = popup.document;
    doc.title = "Signing in…";
    const body = doc.body;
    if (body) {
      body.style.cssText =
        "margin:0;display:grid;place-items:center;height:100vh;" +
        "font:16px system-ui,sans-serif;color:#444;text-align:center;padding:1rem";
      body.textContent = text;
    }
  } catch {
    /* cosmetic — never let it block login */
  }
}

/**
 * Call this once on app start when the page may be an OIDC callback popup. If the
 * page was opened as a popup by {@link loginWithOidcPopup} and its URL carries
 * the OAuth response, it posts that URL to the opener and closes itself, and
 * returns true (the caller should render nothing / a spinner). Returns false
 * otherwise, so normal app rendering proceeds.
 */
export function handleOidcPopupCallback(): boolean {
  if (typeof window === "undefined") return false;
  const opener = window.opener as Window | null;
  if (!opener || opener === window) return false;
  if (!isOidcCallbackUrl()) return false;

  const msg: OidcPopupMessage = { type: OIDC_POPUP_MESSAGE, url: window.location.href };
  try {
    opener.postMessage(msg, window.location.origin);
  } finally {
    window.close();
  }
  return true;
}

/** True if `url` (default: current location) carries an OAuth response. */
export function isOidcCallbackUrl(url?: string): boolean {
  const params = searchParamsOf(url);
  if (!params) return false;
  return (params.has("code") && params.has("state")) || params.has("error");
}

/**
 * Extract a human-readable OAuth error from a callback URL, or null if it is a
 * success response. Combines `error` + `error_description` when present.
 */
export function readOidcError(url?: string): string | null {
  const params = searchParamsOf(url);
  if (!params) return null;
  const error = params.get("error");
  if (!error) return null;
  const desc = params.get("error_description");
  return desc ? `${error}: ${desc}` : error;
}

// ── internals ────────────────────────────────────────────────────────────────

/** How long to wait for OIDC setup before assuming it has hung (see above). */
const OIDC_SETUP_TIMEOUT_MS = 25_000;

/** Reject with `message` if `p` hasn't settled within `ms`. */
function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(message)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

/** Lazily obtain the `Create` OAuthPrompt enum instance from the bindings. */
async function createRegisterPrompt(): Promise<unknown> {
  const mod = (await import("@bindings")) as unknown as {
    OAuthPrompt?: { Create?: { new (): unknown } | (() => unknown) };
  };
  const create = mod.OAuthPrompt?.Create;
  if (!create) return undefined;
  // uniffi enum variants expose both `new()` and a constructor form.
  try {
    return (create as { new (): unknown }) && new (create as { new (): unknown })();
  } catch {
    return (create as () => unknown)();
  }
}

/** Parse the query string of `url` (or the current location) into params. */
function searchParamsOf(url?: string): URLSearchParams | null {
  try {
    if (url) return new URL(url, safeOrigin()).searchParams;
    if (typeof window === "undefined") return null;
    return new URLSearchParams(window.location.search);
  } catch {
    return null;
  }
}

function safeOrigin(): string | undefined {
  return typeof window !== "undefined" ? window.location.origin : undefined;
}

/**
 * Navigate an already-open popup to `loginUrl` and resolve with the callback URL
 * it returns via postMessage. The popup is opened synchronously by the caller
 * (see {@link loginWithOidcPopup}) so the browser doesn't block it; here we only
 * point it at MAS. Rejects if the popup is closed early or `signal` aborts.
 */
function runOidcPopup(popup: Window, loginUrl: string, signal?: AbortSignal): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    try {
      popup.location.href = loginUrl;
    } catch (e) {
      reject(new Error(`Couldn’t open the sign-in page: ${String((e as Error)?.message ?? e)}`));
      return;
    }

    let settled = false;
    const cleanup = () => {
      settled = true;
      window.removeEventListener("message", onMessage);
      clearInterval(poll);
      signal?.removeEventListener("abort", onAbort);
      try {
        if (!popup.closed) popup.close();
      } catch {
        /* cross-origin while on MAS: ignore */
      }
    };

    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as OidcPopupMessage | undefined;
      if (!data || data.type !== OIDC_POPUP_MESSAGE || typeof data.url !== "string") return;
      if (settled) return;
      cleanup();
      resolve(data.url);
    };

    const onAbort = () => {
      if (settled) return;
      cleanup();
      reject(new Error("OIDC login aborted."));
    };

    // The user closing the popup manually must not hang the promise.
    const poll = setInterval(() => {
      if (settled) return;
      if (popup.closed) {
        cleanup();
        reject(new Error("OIDC login window was closed before completing."));
      }
    }, 500);

    window.addEventListener("message", onMessage);
    signal?.addEventListener("abort", onAbort);
  });
}

/**
 * Guidance for the Recovery stream: an OIDC/SSO login provisions a fresh,
 * UNVERIFIED device with no cross-signing/backup secrets (QR login transfers
 * these over the secure channel; SSO does not). After {@link completeOidcLogin}
 * the app must run the recovery hand-off (`src/matrix/recovery.ts`):
 * `recoverWithKey` with the user's recovery key, or `enableRecovery` to
 * bootstrap it, before E2EE rooms can decrypt.
 */
export const OIDC_RECOVERY_NOTE =
  "OIDC/SSO login yields an unverified device without cross-signing/backup " +
  "secrets; hand off to src/matrix/recovery.ts (recoverWithKey / enableRecovery).";
