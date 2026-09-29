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

/**
 * Keeps delegate objects (and the TaskHandles `setDelegate` returns) reachable
 * for the page's lifetime. The generated bindings free Rust handles via a
 * FinalizationRegistry — if a delegate or its TaskHandle is GC'd, the Rust-side
 * listener task is aborted and callbacks silently stop firing (ubrn #406).
 */
const RETAINED_DELEGATES: unknown[] = [];

/**
 * Dependencies for the session delegate, injectable for unit tests (the real
 * ones come from the FFI bindings, which don't load under vitest/jsdom).
 */
export interface SessionDelegateDeps {
  /** Wraps a message as the FFI's expected error type (`ClientError.Generic`). */
  makeError: (msg: string) => Error;
  /** `SlidingSyncVersion.Native` — restore always uses native sliding sync. */
  slidingSyncVersionNative: unknown;
}

/**
 * The FFI `ClientSessionDelegate`, the load-bearing half of persistent login:
 * MAS rotates the refresh token on EVERY refresh (single-use), and the rotated
 * pair lives only in SDK memory — it is never written to IndexedDB. Without
 * this delegate the localStorage snapshot stays frozen at login time, so the
 * first reload after a rotation restores an already-consumed refresh token and
 * MAS refuses it ("Your session has expired"). `saveSessionInKeychain` fires
 * after every OAuth refresh, strictly AFTER the client's in-memory tokens are
 * updated, so `session` here always holds the fresh pair.
 *
 * Both callbacks are called synchronously over the WASM callback bridge: they
 * must not await, and must not re-enter the FFI (ubrn AB-BA deadlock class,
 * uniffi-bindgen-react-native #157/#243). localStorage-only is safe.
 */
export function makeSessionDelegate(deps: SessionDelegateDeps): {
  saveSessionInKeychain(session: any): void;
  retrieveSessionFromKeychain(userId: string): any;
} {
  return {
    saveSessionInKeychain(session: any): void {
      try {
        localStorage.setItem(SESSION_KEY, JSON.stringify(sessionToPersisted(session)));
      } catch {
        // A storage failure must never break the refresh itself; the SDK only
        // logs a throw here anyway. Worst case the next reload loses the
        // session — same as before this delegate existed.
      }
    },
    retrieveSessionFromKeychain(userId: string): any {
      // Only ever invoked under CrossProcessLockConfig.MultiProcess (the
      // cross-process hash-mismatch reload path). We build SingleProcess, so in
      // practice this never runs — implemented anyway so a future config change
      // can't hit an unimplemented callback. NB: this is exactly the callback
      // whose throw-on-fresh-login used to scare us off setSessionDelegate; on
      // this SDK rev it is NOT called during build()/login at all.
      const p = readPersistedSession();
      if (!p || p.userId !== userId) {
        // Expected-error type so the vtable lowers it as ClientError instead of
        // an internal (bridge-wedging) failure.
        throw deps.makeError(`no persisted session for ${userId}`);
      }
      return {
        accessToken: p.accessToken,
        refreshToken: p.refreshToken,
        userId: p.userId,
        deviceId: p.deviceId,
        homeserverUrl: p.homeserverUrl,
        oauthData: p.oauthData ?? (p as unknown as { oidcData?: string }).oidcData,
        slidingSyncVersion: deps.slidingSyncVersionNative,
      };
    },
  };
}

/** Build an unauthenticated client against a homeserver, persisting to IndexedDB. */
export async function buildClient(homeserverUrl: string): Promise<any> {
  const sdk = (await import("@bindings")) as unknown as {
    ClientBuilder: new () => any;
    IndexedDbStoreBuilder: new (name: string) => any;
    SlidingSyncVersionBuilder: { DiscoverNative: unknown };
    SlidingSyncVersion: { Native: unknown };
    ClientError: { Generic: new (inner: { msg: string }) => Error };
    BackupDownloadStrategy: { AfterDecryptionFailure: unknown };
  };
  const store = new sdk.IndexedDbStoreBuilder(STORE_NAME);
  // Persist rotated tokens (see makeSessionDelegate). Under the default
  // SingleProcess lock config the retrieve callback is never called — including
  // during a fresh SSO login — so this cannot re-introduce the historical
  // "throwing retrieveSessionFromKeychain wedges build() for 25s" hang; only
  // saveSessionInKeychain ever fires, and only after refreshes.
  const sessionDelegate = makeSessionDelegate({
    makeError: (msg) => new sdk.ClientError.Generic({ msg }),
    slidingSyncVersionNative: sdk.SlidingSyncVersion.Native,
  });
  RETAINED_DELEGATES.push(sessionDelegate);
  const builder = new sdk.ClientBuilder()
    .homeserverUrl(homeserverUrl)
    // Discover + use native sliding sync (MSC4186). Without this the SyncService
    // (which the widget-open path needs) fails to start on SSO/OIDC logins with a
    // generic ClientError — the QR/#restore paths worked only because they set
    // SlidingSyncVersion.Native on restoreSession. DiscoverNative negotiates it
    // from the homeserver, so it's correct for any HS that advertises SSS.
    .slidingSyncVersionBuilder(sdk.SlidingSyncVersionBuilder.DiscoverNative)
    .indexeddbStore(store)
    // How room keys come out of the server-side key backup once this device
    // holds the backup decryption key (QR grant, recovery key, or the secret
    // gossip that follows an emoji verification). AfterDecryptionFailure = the
    // FFI default and what Element X uses: one session key per undecryptable
    // event, via the SDK's BackupDownloadTask. Made explicit because it defines
    // what "verified" buys: keys arrive lazily per room, not in bulk. OneShot
    // pulls the whole backup in one unpaginated request — the SDK itself says
    // that "doesn't work for any sizeable account". Issue #15.
    .backupDownloadStrategy(sdk.BackupDownloadStrategy.AfterDecryptionFailure)
    .setSessionDelegate(sessionDelegate);
  return await builder.build();
}

/** Clients that already have a ClientDelegate — `setDelegate` is one-shot. */
const AUTH_DELEGATE_ATTACHED = new WeakSet<object>();

/**
 * Register the FFI `ClientDelegate` so a dead session surfaces as a clean
 * re-login prompt instead of an eternal red 401 error. `didReceiveAuthError`
 * fires when a request 401s AND the SDK cannot recover by refreshing — for MAS
 * that is chiefly `invalid_grant` on a revoked/expired refresh token.
 * `isSoftLogout=true` means the server kept the device + E2EE identity: keep
 * the crypto store and only re-auth. `false` means the session is dead.
 *
 * The callback arrives from a Rust `spawn_blocking` context: `onAuthError`
 * must not call back into the FFI synchronously.
 */
export function attachAuthErrorDelegate(
  client: any,
  onAuthError: (isSoftLogout: boolean) => void,
): void {
  if (!client || AUTH_DELEGATE_ATTACHED.has(client)) return;
  try {
    const delegate = {
      didReceiveAuthError(isSoftLogout: boolean): void {
        try {
          onAuthError(!!isSoftLogout);
        } catch {
          /* never throw across the callback bridge */
        }
      },
      onBackgroundTaskErrorReport(_taskName: string, _error: unknown): void {
        /* not interesting for auth handling */
      },
    };
    // The returned TaskHandle's Drop aborts the Rust listener task — retain it
    // (and the delegate) or GC silently disables auth-error delivery.
    const handle = client.setDelegate(delegate);
    RETAINED_DELEGATES.push(delegate, handle);
    AUTH_DELEGATE_ATTACHED.add(client);
  } catch (e) {
    // Best-effort: without the delegate we fall back to the csFetch 401 path.
    // eslint-disable-next-line no-console
    console.warn("could not attach auth-error delegate:", e);
  }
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
 * memory is added; localStorage keeps only what `restoreSession` needs.
 *
 * The login-time snapshot alone is NOT enough: MAS rotates the (single-use)
 * refresh token on every refresh, so the snapshot goes stale within minutes of
 * active use and the next reload would restore a consumed token — MAS's reuse
 * detection then kills the whole session ("Your session has expired"). The
 * ClientSessionDelegate in `buildClient` (see makeSessionDelegate) re-snapshots
 * after every rotation, keeping this key permanently restorable.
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
export interface QrLoginOptions {
  /**
   * Aborts a pending login. The FFI cancels the Rust future, which drops the
   * rendezvous session; the returned promise rejects. Used by the login card to
   * renew an unscanned QR before the server's fixed session TTL (60 s on stock
   * Synapse) runs out — otherwise the clock starts at the click, not the scan.
   */
  signal?: AbortSignal;
}

export async function startQrLogin(
  client: any,
  oidc: OidcConfig,
  cb: QrLoginCallbacks,
  opts: QrLoginOptions = {},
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
  await handler.generate(progressListener, opts.signal ? { signal: opts.signal } : undefined);
}
