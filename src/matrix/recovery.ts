/**
 * Recovery / cross-signing helpers over the rust-sdk `Encryption` FFI
 * (ADR 0011). A non-QR login (SSO/password) does NOT transfer cross-signing or
 * backup secrets, so the freshly-provisioned device comes up *unverified* and
 * cannot decrypt existing E2EE rooms until the user supplies their recovery key
 * (or bootstraps recovery). QR login (ADR 0008) does this automatically over
 * the secure channel; these helpers are the manual equivalent for the SSO path.
 *
 * This module is the single place that touches the encryption FFI so the app
 * (and `RecoveryDialog`) depend on a narrow, string-based surface rather than
 * the generated numeric enums / opaque handles. The concrete methods mirror
 * matrix-sdk-ffi's `EncryptionLike` (0.17 bindings):
 *   recover(recoveryKey) · recoveryState() · verificationState() · backupState()
 *   enableRecovery(wait, passphrase, listener) · resetIdentity() ·
 *   backupExistsOnServer() · {recovery,verification}StateListener(listener)
 */

/** Cross-signing verification of *this* device (`VerificationState`). */
export type VerificationStatus = "unknown" | "verified" | "unverified";

/** Account-level recovery / secret-storage status (`RecoveryState`). */
export type RecoveryStatus = "unknown" | "enabled" | "disabled" | "incomplete";

/** Server-side key-backup status (`BackupState`). */
export type BackupStatus =
  | "unknown"
  | "creating"
  | "enabling"
  | "resuming"
  | "enabled"
  | "downloading"
  | "disabling";

// The generated FFI enums are plain numeric enums (ordinal 0..n in declaration
// order). We map ordinals to stable strings so nothing here depends on the
// generated layout (which bindings.d.ts intentionally does not re-export).
const VERIFICATION_BY_ORDINAL: readonly VerificationStatus[] = [
  "unknown",
  "verified",
  "unverified",
];
const RECOVERY_BY_ORDINAL: readonly RecoveryStatus[] = [
  "unknown",
  "enabled",
  "disabled",
  "incomplete",
];
const BACKUP_BY_ORDINAL: readonly BackupStatus[] = [
  "unknown",
  "creating",
  "enabling",
  "resuming",
  "enabled",
  "downloading",
  "disabling",
];

/** A task handle returned by the *StateListener FFI methods. */
export interface TaskHandle {
  cancel(): void;
  isFinished(): boolean;
}

/**
 * Narrow view of the FFI `Encryption` object — only the members these helpers
 * use. `client.encryption()` returns the real object; we cast to this so the
 * app can keep the client loosely typed (`any`) as elsewhere.
 */
export interface EncryptionApi {
  recover(recoveryKey: string, asyncOpts_?: { signal: AbortSignal }): Promise<void>;
  enableRecovery(
    waitForBackupsToUpload: boolean,
    passphrase: string | undefined,
    progressListener: { onUpdate(status: unknown): void },
    asyncOpts_?: { signal: AbortSignal },
  ): Promise<string>;
  resetIdentity(asyncOpts_?: { signal: AbortSignal }): Promise<unknown>;
  backupExistsOnServer(asyncOpts_?: { signal: AbortSignal }): Promise<boolean>;
  recoveryState(): number;
  verificationState(): number;
  backupState(): number;
  recoveryStateListener(listener: { onUpdate(status: number): void }): TaskHandle;
  verificationStateListener(listener: { onUpdate(status: number): void }): TaskHandle;
}

/** Get the encryption FFI object off an (untyped) client. */
export function getEncryption(client: unknown): EncryptionApi {
  return (client as { encryption(): EncryptionApi }).encryption();
}

/** Snapshot of everything the RecoveryDialog renders. */
export interface EncryptionStatus {
  verification: VerificationStatus;
  recovery: RecoveryStatus;
  backup: BackupStatus;
}

/** Read the current (synchronous) verification / recovery / backup state. */
export function readEncryptionStatus(enc: EncryptionApi): EncryptionStatus {
  return {
    verification: VERIFICATION_BY_ORDINAL[enc.verificationState()] ?? "unknown",
    recovery: RECOVERY_BY_ORDINAL[enc.recoveryState()] ?? "unknown",
    backup: BACKUP_BY_ORDINAL[enc.backupState()] ?? "unknown",
  };
}

/** True once this device is cross-signed and can decrypt E2EE history. */
export function isDeviceUsable(s: EncryptionStatus): boolean {
  return s.verification === "verified";
}

/**
 * Import cross-signing + backup secrets from Recovery using the user's recovery
 * key (a.k.a. security key/phrase). On success the device becomes verified and
 * key backup is enabled, so E2EE rooms decrypt. Throws on a wrong/malformed key.
 */
export async function recoverWithKey(
  enc: EncryptionApi,
  recoveryKey: string,
  signal?: AbortSignal,
): Promise<void> {
  await enc.recover(recoveryKey.trim(), signal ? { signal } : undefined);
}

/** Progress of {@link enableRecovery}, surfaced to the UI as a string tag. */
export type EnableRecoveryPhase =
  | "starting"
  | "creating-backup"
  | "creating-recovery-key"
  | "backing-up"
  | "room-key-upload-error"
  | "done";

const ENABLE_RECOVERY_PHASE_BY_TAG: Record<string, EnableRecoveryPhase> = {
  Starting: "starting",
  CreatingBackup: "creating-backup",
  CreatingRecoveryKey: "creating-recovery-key",
  BackingUp: "backing-up",
  RoomKeyUploadError: "room-key-upload-error",
  Done: "done",
};

/**
 * Bootstrap recovery for an account that has none (`recovery === "disabled"`):
 * creates cross-signing + a server-side key backup and returns a freshly
 * generated recovery key the user MUST save. Only meaningful when the current
 * device is already able to cross-sign (e.g. right after an interactive
 * verification); otherwise prefer {@link recoverWithKey}.
 *
 * @returns the new recovery key to display once for the user to store.
 */
export async function enableRecovery(
  enc: EncryptionApi,
  onPhase?: (phase: EnableRecoveryPhase) => void,
  passphrase?: string,
  signal?: AbortSignal,
): Promise<string> {
  const progressListener = {
    onUpdate: (status: unknown) => {
      const tag = (status as { tag?: string })?.tag ?? "";
      const phase = ENABLE_RECOVERY_PHASE_BY_TAG[tag];
      if (phase) onPhase?.(phase);
    },
  };
  return enc.enableRecovery(
    true,
    passphrase,
    progressListener,
    signal ? { signal } : undefined,
  );
}

/**
 * Does a key backup exist on the server? The `BackupState` listener is
 * unreliable for the no-backup-vs-inaccessible-backup distinction, so the FFI
 * requires an explicit server poll (see the FFI doc-comment on this method).
 */
export async function backupExistsOnServer(
  enc: EncryptionApi,
  signal?: AbortSignal,
): Promise<boolean> {
  return enc.backupExistsOnServer(signal ? { signal } : undefined);
}

/**
 * Subscribe to verification-state changes (e.g. the moment `recover` completes
 * and the device flips to `verified`). Returns a handle; call `.cancel()` on
 * unmount. Fires with the current value on registration.
 */
export function onVerificationChange(
  enc: EncryptionApi,
  cb: (status: VerificationStatus) => void,
): TaskHandle {
  return enc.verificationStateListener({
    onUpdate: (n: number) => cb(VERIFICATION_BY_ORDINAL[n] ?? "unknown"),
  });
}

/** Subscribe to recovery-state changes. Returns a handle; `.cancel()` on unmount. */
export function onRecoveryChange(
  enc: EncryptionApi,
  cb: (status: RecoveryStatus) => void,
): TaskHandle {
  return enc.recoveryStateListener({
    onUpdate: (n: number) => cb(RECOVERY_BY_ORDINAL[n] ?? "unknown"),
  });
}
