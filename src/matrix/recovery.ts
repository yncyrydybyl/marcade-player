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
  recoverAndFixBackup(recoveryKey: string, asyncOpts_?: { signal: AbortSignal }): Promise<void>;
  waitForE2eeInitializationTasks(asyncOpts_?: { signal: AbortSignal }): Promise<void>;
  hasDevicesToVerifyAgainst(asyncOpts_?: { signal: AbortSignal }): Promise<boolean>;
  userIdentity(
    userId: string,
    fallbackToServer: boolean,
    asyncOpts_?: { signal: AbortSignal },
  ): Promise<unknown | undefined>;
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
  backupStateListener(listener: { onUpdate(status: number): void }): TaskHandle;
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

/**
 * True once this device is cross-signed. NB: that alone does not make history
 * readable — the megolm backup key travels separately (QR secrets bundle,
 * recovery key, or the secret gossip after an emoji verification). Use
 * {@link isDeviceFullyProvisioned} when the question is "can it decrypt".
 */
export function isDeviceUsable(s: EncryptionStatus): boolean {
  return s.verification === "verified";
}

/**
 * True once the device is verified AND the server-side key backup is enabled
 * on it, i.e. it holds the backup decryption key and the SDK will fetch room
 * keys from the backup (per session, on decryption failure — see buildClient).
 */
export function isDeviceFullyProvisioned(s: EncryptionStatus): boolean {
  return s.verification === "verified" && s.backup === "enabled";
}

/**
 * Import cross-signing + backup secrets from Recovery using the user's recovery
 * key (a.k.a. security key/phrase). On success the device becomes verified and
 * key backup is enabled, so E2EE rooms decrypt. Throws on a wrong/malformed key.
 *
 * Uses `recoverAndFixBackup` (not plain `recover`), matching Element X: when the
 * backup decryption key in secret storage is missing/invalid/inconsistent with
 * the server's backup, plain `recover()` throws AFTER already importing
 * cross-signing — the device is verified but the flow reports failure (upstream
 * rust-sdk PR #6252 added the fixing variant for exactly this). The SDK strips
 * all whitespace from the key itself, so only trim for tidiness — never
 * re-format the input (it may be a passphrase on passphrase-protected accounts).
 */
export async function recoverWithKey(
  enc: EncryptionApi,
  recoveryKey: string,
  signal?: AbortSignal,
): Promise<void> {
  await enc.recoverAndFixBackup(recoveryKey.trim(), signal ? { signal } : undefined);
}

/**
 * What a failed `recover*` call means for the user. Derived from the uniffi
 * `RecoveryError` variant tags (see the generated bindings + rust-sdk
 * `bindings/matrix-sdk-ffi/src/encryption.rs`).
 */
export type RecoveryFailureKind =
  /** Secret-storage unlock failed — wrong/malformed key (or wrong passphrase). */
  | "wrong-key"
  /**
   * The key WAS accepted (secret storage opened) but importing a stored secret
   * failed — the account's stored secrets are damaged, not the user's key.
   * The device may still have become verified (check verificationState!).
   */
  | "import"
  /** Network/SDK error — retrying can help; the key wasn't judged at all. */
  | "network"
  /** enableRecovery-only: a backup exists on the server we're not connected to. */
  | "backup-exists"
  | "unknown";

export interface RecoveryFailure {
  kind: RecoveryFailureKind;
  /** Full technical detail (variant tag + inner messages) for logs/support. */
  detail: string;
}

/**
 * Map a rejected `recover*`/`enableRecovery` promise to a stable failure kind +
 * the real underlying message. The generated uniffi errors carry the cause in
 * `.inner` (`{errorMessage}` or `{source}`) — `e.message` is only
 * `"RecoveryError.<Variant>"`, so surfacing `.inner` is what makes errors
 * actionable (the old dialog dropped it, which made every failure look like a
 * wrong key).
 */
export function classifyRecoveryError(e: unknown): RecoveryFailure {
  const err = e as {
    tag?: string;
    inner?: { errorMessage?: string; source?: unknown };
    message?: string;
  } | null;
  const detail = describeFfiError(e);
  switch (err?.tag) {
    case "SecretStorage":
      return { kind: "wrong-key", detail };
    case "Import":
      return { kind: "import", detail };
    case "Client":
      return { kind: "network", detail };
    case "BackupExistsOnServer":
      return { kind: "backup-exists", detail };
    default:
      return { kind: "unknown", detail };
  }
}

/** Flatten a (possibly nested) uniffi error into one readable line. */
export function describeFfiError(e: unknown): string {
  const parts: string[] = [];
  let cur: unknown = e;
  for (let depth = 0; cur && depth < 5; depth++) {
    const err = cur as {
      tag?: string;
      message?: string;
      inner?: { errorMessage?: string; msg?: string; source?: unknown };
    };
    if (err.message) parts.push(err.message);
    else if (err.tag) parts.push(String(err.tag));
    if (err.inner?.errorMessage) parts.push(err.inner.errorMessage);
    if (err.inner?.msg) parts.push(err.inner.msg);
    cur = err.inner?.source;
  }
  // Cap the detail: parts of it derive from server/account-data content, and a
  // hostile or corrupt value must not flood the UI or the console.
  const line = parts.filter(Boolean).join(": ").slice(0, 300);
  return line || String(e).slice(0, 300);
}

/**
 * Cosmetic sanity check of a pasted recovery key, for a HINT after a wrong-key
 * error — never a gate (the input may be a recovery *passphrase*, which has no
 * fixed format, and the SDK is the only authority on validity). A base58 key is
 * 48 chars from the Bitcoin alphabet (no 0, O, I, l), whitespace irrelevant.
 */
export function recoveryKeyFormatHint(input: string): string | null {
  const compact = input.replace(/\s+/g, "");
  if (!compact) return null;
  // Deliberately generic: echoing the offending characters would render
  // fragments of the typed secret (possibly a passphrase) into the DOM.
  if (/[^1-9A-HJ-NP-Za-km-z]/.test(compact)) {
    return "it contains characters that never appear in a recovery key (0, O, I and l are never used) — if this is a recovery passphrase instead, check it for typos";
  }
  if (compact.length !== 48) {
    return `a recovery key has 48 characters, this input has ${compact.length} — check for missing/extra characters (or it may be a passphrase)`;
  }
  return null;
}

/**
 * Wait (via the E2EE init task) until verification/recovery state reads are
 * meaningful. On a fresh restore the states are computed by a background task
 * doing network round-trips; reading them earlier yields stale "unknown".
 * Bounded — a hung init must not wedge the dialog.
 */
export async function waitForE2eeInit(enc: EncryptionApi, timeoutMs = 10_000): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      enc.waitForE2eeInitializationTasks().catch(() => {}),
      new Promise<void>((r) => {
        timer = setTimeout(r, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Resolve `true` as soon as this device reads `verified`, `false` on timeout.
 * Listener-driven (the listener replays the current value on attach), so it
 * also covers the it-was-already-verified case with no race.
 */
export function waitForVerified(enc: EncryptionApi, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    let handle: TaskHandle | null = null;
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      // Cancel outside the FFI callback frame — freeing the listener from
      // within its own dispatch is the kind of re-entrancy the uniffi layer
      // is known to dislike (cf. rust-sdk #6669 for setDelegate).
      queueMicrotask(() => handle?.cancel());
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    try {
      handle = enc.verificationStateListener({
        onUpdate: (n: number) => {
          if ((VERIFICATION_BY_ORDINAL[n] ?? "unknown") === "verified") finish(true);
        },
      });
    } catch {
      finish(false);
    }
  });
}

/**
 * Resolve `true` as soon as the key backup reads `enabled` on this device,
 * `false` on timeout. After an emoji verification of one of our own devices
 * the rust-sdk asks that device for the missing secrets (m.secret.request);
 * when the backup key arrives, `Backups::maybe_enable_backups` flips the
 * backup state to Enabled — that flip is the only observable "the keys are
 * here" signal the FFI offers. Listener-driven (replays the current value on
 * attach). A missing/throwing listener resolves `false` right away.
 */
export function waitForBackupEnabled(enc: EncryptionApi, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    let handle: TaskHandle | null = null;
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      queueMicrotask(() => handle?.cancel());
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    try {
      handle = enc.backupStateListener({
        onUpdate: (n: number) => {
          if ((BACKUP_BY_ORDINAL[n] ?? "unknown") === "enabled") finish(true);
        },
      });
    } catch {
      finish(false);
    }
  });
}

/** Subscribe to backup-state changes; returns an unsubscribe. */
export function onBackupChange(enc: EncryptionApi, cb: (s: BackupStatus) => void): () => void {
  let handle: TaskHandle | null = null;
  try {
    handle = enc.backupStateListener({
      onUpdate: (n: number) => cb(BACKUP_BY_ORDINAL[n] ?? "unknown"),
    });
  } catch {
    return () => {};
  }
  return () => queueMicrotask(() => handle?.cancel());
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
