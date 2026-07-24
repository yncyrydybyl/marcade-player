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
  /** Called when the QR code is ready to display (the existing device scans it). */
  onQrReady: (qr: unknown) => void;
  /** Called on each progress transition. */
  onPhase: (phase: QrPhase) => void;
}

/** Build an unauthenticated client against a homeserver, persisting to IndexedDB. */
export async function buildClient(homeserverUrl: string): Promise<unknown> {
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
        cb.onQrReady(state?.inner?.qrCode ?? state?.qrCode);
      }
    },
  };

  // `generate` drives the MSC4108 flow: this device shows the QR, the existing
  // device scans + grants, then the session is established.
  await handler.generate(progressListener);
}
