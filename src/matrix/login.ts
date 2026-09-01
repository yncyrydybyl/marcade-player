/**
 * QR-code login (Step 2, ADR 0003/0008) — the Player is the *new* device: it
 * builds a client, then generates a QR code that an existing signed-in device
 * scans and grants (MSC4108, OIDC/MAS). On success the session + cross-signing
 * secrets are provisioned and persisted to IndexedDB, so no recovery UI is
 * needed for M1.
 *
 * Clean-room from the matrix-sdk-ffi API (ClientBuilder / newLoginWithQrCodeHandler
 * / generate), not copied from aurora (ADR 0009).
 */

/** OIDC client metadata for MSC4108 (a public client; no secret — static hosting ok). */
export interface OidcConfig {
  clientName: string;
  redirectUri: string;
  clientUri: string;
}

export type QrPhase =
  | "starting"
  | "qr-ready"
  | "qr-scanned"
  | "waiting-for-token"
  | "syncing-secrets"
  | "done";

export interface QrLoginCallbacks {
  /** Called with the QR payload bytes to render (the existing device scans it). */
  onQrReady: (bytes: Uint8Array) => void;
  /** Called on each progress transition. */
  onPhase: (phase: QrPhase) => void;
  /**
   * Called once the existing device has scanned the QR (phase `qr-scanned`).
   * In this flow the *existing* device (the phone) displays the 2-digit check
   * code; the user reads it there and submits it here so we can confirm the
   * secure channel (MSC4108). `submit` calls the FFI `CheckCodeSender.send`.
   */
  onCheckCodeRequired?: (submit: (code: number) => Promise<void>) => void;
  /**
   * Called in phase `waiting-for-token` with the RFC8628 device-grant
   * `user_code`. MAS shows this on the approval screen the existing device
   * opens; surfacing it here lets the user cross-check the two match before
   * approving.
   */
  onUserCode?: (userCode: string) => void;
}

/**
 * IndexedDB store name (the rust-sdk derives DB names `{STORE_NAME}::matrix-sdk-*`
 * from this). Stable so a completed session persists to the same place.
 */
const STORE_NAME = "marcade";

/** Build an unauthenticated client against a homeserver, persisting to IndexedDB. */
export async function buildClient(homeserverUrl: string): Promise<any> {
  const sdk = (await import("@bindings")) as unknown as {
    ClientBuilder: new () => any;
    IndexedDbStoreBuilder: new (name: string) => any;
    SlidingSyncVersionBuilder: { DiscoverNative: unknown };
  };
  const store = new sdk.IndexedDbStoreBuilder(STORE_NAME);
  const builder = new sdk.ClientBuilder()
    .homeserverUrl(homeserverUrl)
    // Discover + use native sliding sync (MSC4186). Without this the SyncService
    // (which the widget-open path needs) fails to start on SSO/OIDC logins with a
    // generic ClientError — the QR/#restore paths worked only because they set
    // SlidingSyncVersion.Native on restoreSession. DiscoverNative negotiates it
    // from the homeserver, so it's correct for any HS that advertises SSS.
    .slidingSyncVersionBuilder(sdk.SlidingSyncVersionBuilder.DiscoverNative)
    .indexeddbStore(store);
  // NB: we intentionally do NOT set a ClientSessionDelegate here. It would persist
  // refreshed tokens (nice for reload-survival), but its `retrieveSessionFrom
  // keychain` reload callback must throw when there's no stored session — exactly
  // the state during a FRESH SSO login — and that throw can wedge the WASM callback
  // bridge, hanging `build()` until the 25s OIDC setup timeout. Reload-survival is
  // instead handled by the on-401 force-refresh in api.ts (csFetch → the SDK's
  // automatic OAuth refresh), which needs no delegate.
  return await builder.build();
}

/**
 * Delete any persisted Matrix IndexedDB stores (crypto + state) before a fresh
 * QR login.
 *
 * Why this is required: QR login is the *new device* flow. `finish_login`
 * generates a fresh Curve25519 account and calls `BaseClient::activate(…,
 * Some(account))` → `OlmMachine::with_store(…, custom_account = Some)`. That
 * function **rejects a custom account whenever the crypto store already holds
 * ANY Olm account** (`load_account().is_some() && custom_account.is_some()` →
 * `CryptoStoreError::MismatchedAccount`), which the SDK surfaces as
 * `QRCodeLoginError::SessionTokens` and the FFI collapses to the opaque
 * `HumanQrLoginError.Unknown`. Because Marcade reuses one persistent IndexedDB
 * store, a leftover account from a previous (failed) attempt or any earlier
 * crypto init makes every subsequent QR login fail deterministically right
 * after `whoami`, before the device keys are ever uploaded. Starting each login
 * from an empty crypto store makes `load_account()` return `None`, the branch
 * that accepts the freshly generated account.
 */
export async function wipeMatrixStores(): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  let names: string[] = [];
  // `indexedDB.databases()` is available in Chromium (Marcade's target). Fall
  // back to the known rust-sdk database names if it isn't.
  if (typeof (indexedDB as any).databases === "function") {
    try {
      const dbs = (await (indexedDB as any).databases()) as { name?: string }[];
      names = dbs.map((d) => d.name).filter((n): n is string => !!n);
    } catch {
      /* fall through to the known-name fallback */
    }
  }
  if (names.length === 0) {
    // Fallback when databases() is unavailable. Names the rust-sdk derives from
    // STORE_NAME: 0.17 uses `<name>`, `<name>::event_cache`, `<name>::media`;
    // 0.15 split crypto/state into `<name>::matrix-sdk-*`. Cover both.
    names = [
      STORE_NAME,
      `${STORE_NAME}::event_cache`,
      `${STORE_NAME}::media`,
      `${STORE_NAME}::matrix-sdk-crypto`,
      `${STORE_NAME}::matrix-sdk-crypto-meta`,
      `${STORE_NAME}::matrix-sdk-state`,
    ];
  }
  await Promise.all(
    // Every database the SDK derives from STORE_NAME — `marcade` itself and any
    // `marcade::*`. The 0.17 bump renamed these (no more `matrix-sdk` in the
    // name), so match on the STORE_NAME prefix, not a substring, or the wipe
    // silently deletes nothing and a stale Olm account survives.
    names
      .filter((n) => n === STORE_NAME || n.startsWith(`${STORE_NAME}::`))
      .map(
        (n) =>
          new Promise<void>((resolve) => {
            const req = indexedDB.deleteDatabase(n);
            req.onsuccess = () => resolve();
            req.onerror = () => resolve();
            req.onblocked = () => resolve();
          }),
      ),
  );
}

export interface RestoreSession {
  accessToken: string;
  userId: string;
  deviceId: string;
  homeserverUrl: string;
}

/**
 * TEST FIXTURE: restore a client from an existing access token, bypassing the
 * QR-login flow. Production login is QR-only (ADR 0008); this exists so the M1
 * widget-render E2E can verify the driver without the interactive grant dance.
 */
export async function restoreFromToken(s: RestoreSession): Promise<any> {
  const sdk = (await import("@bindings")) as unknown as {
    SlidingSyncVersion: { Native: unknown; None: unknown };
  };
  const client = await buildClient(s.homeserverUrl);
  await client.restoreSession({
    accessToken: s.accessToken,
    refreshToken: undefined,
    userId: s.userId,
    deviceId: s.deviceId,
    homeserverUrl: s.homeserverUrl,
    oauthData: undefined,
    slidingSyncVersion: sdk.SlidingSyncVersion.Native,
  });
  return client;
}

/**
 * Session persistence for reload-survival (G1, ADR 0008).
 *
 * The rust-sdk persists crypto + room state to IndexedDB (STORE_NAME), but NOT
 * the session tokens themselves — `buildClient` comes up unauthenticated and the
 * SDK only knows who you are after `restoreSession(session)`. So after a
 * successful QR grant we snapshot `client.session()` (access/refresh tokens,
 * ids, and the opaque `oidcData` blob needed to refresh MAS tokens) to
 * localStorage, and on the next app start we restore it against the same
 * IndexedDB store. Nothing secret beyond the tokens the SDK already holds in
 * IndexedDB is added; localStorage keeps only what `restoreSession` needs.
 */
const SESSION_KEY = "marcade.session.v1";

interface PersistedSession {
  accessToken: string;
  refreshToken?: string;
  userId: string;
  deviceId: string;
  homeserverUrl: string;
  // The opaque MAS OAuth refresh blob. NB: the 0.17 rust-sdk `Session` renamed
  // this field `oidcData` → `oauthData`; we persist under the new name and still
  // read a legacy `oidcData` on restore for sessions stored before the bump.
  oauthData?: string;
}

/** Map a rust-sdk FFI `Session`/`session()` snapshot to our persisted shape. */
function sessionToPersisted(s: any): PersistedSession {
  return {
    accessToken: s.accessToken,
    refreshToken: s.refreshToken ?? undefined,
    userId: s.userId,
    deviceId: s.deviceId,
    homeserverUrl: s.homeserverUrl,
    oauthData: s.oauthData ?? undefined,
  };
}

/** Read the persisted session, or null (clearing a corrupt entry). */
function readPersistedSession(): PersistedSession | null {
  let raw: string | null;
  try {
    raw = localStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    return JSON.parse(raw) as PersistedSession;
  } catch {
    clearPersistedSession();
    return null;
  }
}

/** Snapshot the authenticated client's session so a reload can restore it. */
export async function persistSession(client: any): Promise<void> {
  try {
    const s = await client.session();
    localStorage.setItem(SESSION_KEY, JSON.stringify(sessionToPersisted(s)));
  } catch (e) {
    // Never block login on a persistence failure (e.g. storage disabled).
    // eslint-disable-next-line no-console
    console.warn("could not persist session:", e);
  }
}

/** True if there is a persisted session to try restoring (cheap, sync). */
export function hasPersistedSession(): boolean {
  try {
    return localStorage.getItem(SESSION_KEY) !== null;
  } catch {
    return false;
  }
}

/** Forget the persisted session (on logout, or when restore proves stale). */
export function clearPersistedSession(): void {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * "Skip recovery for now" is remembered per device (ADR 0011): a non-QR login
 * leaves the device unverified, and we nudge the user to enter their recovery
 * key via a banner. Once they dismiss it we keep it dismissed for that device
 * (across reloads) so it doesn't nag; it clears when recovery actually succeeds.
 */
const RECOVERY_DISMISS_KEY = "marcade.recovery.dismissed.v1";

export function markRecoveryDismissed(deviceId: string): void {
  try {
    localStorage.setItem(RECOVERY_DISMISS_KEY, deviceId);
  } catch {
    /* ignore */
  }
}

export function isRecoveryDismissed(deviceId: string): boolean {
  try {
    return localStorage.getItem(RECOVERY_DISMISS_KEY) === deviceId;
  } catch {
    return false;
  }
}

export function clearRecoveryDismissed(): void {
  try {
    localStorage.removeItem(RECOVERY_DISMISS_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Deferred crypto-store wipe for logout (issue #6).
 *
 * A logout wants to wipe the rust-sdk crypto/state IndexedDB so the next login
 * starts clean. But the still-live client holds those databases open, so
 * `deleteDatabase` would fire `onblocked` and leave them intact — and a leftover
 * Olm account then makes the next QR login fail with MismatchedAccount (see
 * `wipeMatrixStores`). So logout instead *requests* a wipe and reloads: a fresh
 * page holds no handles, and `consumeWipeOnBoot()` runs the wipe on next boot.
 * Uses sessionStorage so the request never outlives the tab.
 */
const WIPE_ON_BOOT_KEY = "marcade.wipeOnBoot.v1";

export function requestWipeOnBoot(): void {
  try {
    sessionStorage.setItem(WIPE_ON_BOOT_KEY, "1");
  } catch {
    /* ignore */
  }
}

/** If a wipe was requested before the last reload, run it once and clear it. */
export async function consumeWipeOnBoot(): Promise<void> {
  let flagged = false;
  try {
    flagged = sessionStorage.getItem(WIPE_ON_BOOT_KEY) === "1";
  } catch {
    return;
  }
  if (!flagged) return;
  try {
    sessionStorage.removeItem(WIPE_ON_BOOT_KEY);
  } catch {
    /* ignore */
  }
  await wipeMatrixStores();
}

/**
 * Restore a client from the persisted session, or null if there is nothing to
 * restore. On any failure the stored session is cleared so the user cleanly
 * falls back to QR login rather than getting stuck.
 */
export async function restorePersistedSession(): Promise<any | null> {
  const p = readPersistedSession();
  if (!p) return null;

  try {
    const sdk = (await import("@bindings")) as unknown as {
      SlidingSyncVersion: { Native: unknown };
    };
    const client = await buildClient(p.homeserverUrl);
    await client.restoreSession({
      accessToken: p.accessToken,
      refreshToken: p.refreshToken,
      userId: p.userId,
      deviceId: p.deviceId,
      homeserverUrl: p.homeserverUrl,
      // Prefer the 0.17 `oauthData`; fall back to the pre-bump `oidcData` blob.
      oauthData: p.oauthData ?? (p as unknown as { oidcData?: string }).oidcData,
      slidingSyncVersion: sdk.SlidingSyncVersion.Native,
    });
    return client;
  } catch (e) {
    // Only a definitive auth rejection means the session is dead. Anything else
    // (offline, homeserver hiccup, WASM init failure) must NOT clear the stored
    // session — a reload on a train would otherwise permanently log the user out
    // (and the next QR login wipes the crypto store on top).
    const msg = String((e as Error)?.message ?? e);
    const authDead = /M_UNKNOWN_TOKEN|UnknownToken|invalid.*token|401/i.test(msg);
    // eslint-disable-next-line no-console
    console.warn(`session restore failed (${authDead ? "auth — clearing" : "transient — keeping"}):`, e);
    if (authDead) clearPersistedSession();
    return null;
  }
}

const PHASE_BY_TAG: Record<string, QrPhase> = {
  Starting: "starting",
  QrReady: "qr-ready",
  QrScanned: "qr-scanned",
  WaitingForToken: "waiting-for-token",
  SyncingSecrets: "syncing-secrets",
  Done: "done",
};

/**
 * Start QR login on a built client. Resolves when login completes (Done) or
 * rejects on error. The QR to display is delivered via callbacks.onQrReady.
 */
export async function startQrLogin(
  client: any,
  oidc: OidcConfig,
  cb: QrLoginCallbacks,
): Promise<void> {
  const handler = client.newLoginWithQrCodeHandler({
    clientName: oidc.clientName,
    redirectUri: oidc.redirectUri,
    clientUri: oidc.clientUri,
    logoUri: undefined,
    tosUri: undefined,
    policyUri: undefined,
    // Required Map<String,String> (issuer → pre-registered client_id); empty ⇒
    // dynamic client registration with MAS.
    staticRegistrations: new Map<string, string>(),
  });

  const progressListener = {
    onUpdate: (state: any) => {
      const tag: string = state?.tag ?? "";
      const phase = PHASE_BY_TAG[tag];
      if (phase) cb.onPhase(phase);
      if (tag === "QrReady") {
        const qrCode = state?.inner?.qrCode ?? state?.qrCode;
        // toBytes() is our fork's FFI addition (ADR 0005) — the raw QR payload
        // to render as an image for the existing device to scan.
        const bytes = qrCode?.toBytes?.();
        cb.onQrReady(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes ?? []));
      }
      if (tag === "QrScanned") {
        // The existing device scanned us and is now showing a check code. It
        // hands us a CheckCodeSender; the user reads the code off that device
        // and we send it back to prove the channel is secure.
        const sender = state?.inner?.checkCodeSender ?? state?.checkCodeSender;
        if (sender?.send) {
          cb.onCheckCodeRequired?.((code: number) => sender.send(code));
        }
      }
      if (tag === "WaitingForToken") {
        // The device-authorization grant is in flight; MAS may ask the existing
        // device to confirm this user_code. Surface it so the user can verify.
        const userCode = state?.inner?.userCode ?? state?.userCode;
        if (userCode) cb.onUserCode?.(String(userCode));
      }
    },
  };

  // `generate` drives the MSC4108 flow: this device shows the QR, the existing
  // device scans + grants, then the session is established.
  await handler.generate(progressListener);
}
