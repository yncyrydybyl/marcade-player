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

/** Build an unauthenticated client against a homeserver, persisting to IndexedDB. */
export async function buildClient(homeserverUrl: string): Promise<any> {
  const sdk = (await import("@bindings")) as unknown as {
    ClientBuilder: new () => any;
    IndexedDbStoreBuilder: new () => any;
  };
  const store = new sdk.IndexedDbStoreBuilder();
  const builder = new sdk.ClientBuilder()
    .homeserverUrl(homeserverUrl)
    .indexeddbStore(store);
  return await builder.build();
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
    oidcData: undefined,
    slidingSyncVersion: sdk.SlidingSyncVersion.Native,
  });
  return client;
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
