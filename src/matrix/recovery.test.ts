/**
 * Unit tests for the recovery helpers: error classification (the uniffi
 * `.tag`/`.inner` shapes), key-format hints, the fix-backup recover call and
 * the bounded verified/init waits.
 */
import { describe, expect, it } from "vitest";
import {
  classifyRecoveryError,
  describeFfiError,
  recoverWithKey,
  recoveryKeyFormatHint,
  waitForE2eeInit,
  waitForVerified,
  type EncryptionApi,
  isDeviceFullyProvisioned,
  waitForBackupEnabled,
} from "./recovery";

/** Build an error shaped like the generated uniffi RecoveryError variants. */
function ffiError(tag: string, inner?: Record<string, unknown>): Error {
  const e = new Error(`RecoveryError.${tag}`);
  Object.assign(e, { tag, inner });
  return e;
}

describe("classifyRecoveryError", () => {
  it("maps SecretStorage to wrong-key and keeps the real message", () => {
    const r = classifyRecoveryError(
      ffiError("SecretStorage", { errorMessage: "the MAC check failed" }),
    );
    expect(r.kind).toBe("wrong-key");
    expect(r.detail).toContain("the MAC check failed");
  });

  it("maps Import to its own kind (key was correct)", () => {
    const r = classifyRecoveryError(
      ffiError("Import", { errorMessage: "Error while importing m.megolm_backup.v1: mac" }),
    );
    expect(r.kind).toBe("import");
    expect(r.detail).toContain("m.megolm_backup.v1");
  });

  it("maps Client (nested source error) to network", () => {
    const source = new Error("ClientError.Generic");
    Object.assign(source, { tag: "Generic", inner: { msg: "connection reset" } });
    const r = classifyRecoveryError(ffiError("Client", { source }));
    expect(r.kind).toBe("network");
    expect(r.detail).toContain("connection reset");
  });

  it("maps BackupExistsOnServer and unknown shapes", () => {
    expect(classifyRecoveryError(ffiError("BackupExistsOnServer")).kind).toBe("backup-exists");
    expect(classifyRecoveryError(new Error("boom")).kind).toBe("unknown");
    expect(classifyRecoveryError("plain string").kind).toBe("unknown");
  });
});

describe("describeFfiError", () => {
  it("flattens nested inner/source chains into one line", () => {
    const source = new Error("ClientError.Generic");
    Object.assign(source, { inner: { msg: "timeout" } });
    const line = describeFfiError(ffiError("Client", { source }));
    expect(line).toContain("RecoveryError.Client");
    expect(line).toContain("timeout");
  });

  it("stringifies non-errors", () => {
    expect(describeFfiError("oops")).toBe("oops");
  });
});

describe("recoveryKeyFormatHint", () => {
  // A structurally plausible key: 48 chars from the bitcoin-base58 alphabet.
  const plausible = "EsTx".repeat(12);

  it("accepts a plausible key, with or without grouping whitespace", () => {
    expect(recoveryKeyFormatHint(plausible)).toBeNull();
    const grouped = plausible.match(/.{4}/g)!.join(" ");
    expect(recoveryKeyFormatHint(grouped)).toBeNull();
  });

  it("flags characters outside the base58 alphabet", () => {
    const hint = recoveryKeyFormatHint(plausible.slice(0, 47) + "0");
    expect(hint).toMatch(/0/);
  });

  it("flags a wrong length", () => {
    expect(recoveryKeyFormatHint("EsTx")).toMatch(/48/);
  });

  it("stays quiet on empty input", () => {
    expect(recoveryKeyFormatHint("   ")).toBeNull();
  });
});

describe("recoverWithKey", () => {
  it("calls recoverAndFixBackup (not plain recover) with the trimmed key", async () => {
    const calls: string[] = [];
    const enc = {
      recover: async (k: string) => void calls.push(`recover:${k}`),
      recoverAndFixBackup: async (k: string) => void calls.push(`fix:${k}`),
    } as unknown as EncryptionApi;
    await recoverWithKey(enc, "  myKey  ");
    expect(calls).toEqual(["fix:myKey"]);
  });
});

describe("waitForVerified", () => {
  const encWith = (initial: number, later?: { after: number; value: number }) => {
    return {
      verificationStateListener(l: { onUpdate(n: number): void }) {
        l.onUpdate(initial);
        if (later) setTimeout(() => l.onUpdate(later.value), later.after);
        return { cancel() {}, isFinished: () => false };
      },
    } as unknown as EncryptionApi;
  };

  it("resolves true immediately when already verified (listener replay)", async () => {
    await expect(waitForVerified(encWith(1), 1000)).resolves.toBe(true);
  });

  it("resolves true when the state flips later", async () => {
    await expect(waitForVerified(encWith(2, { after: 20, value: 1 }), 1000)).resolves.toBe(true);
  });

  it("resolves false on timeout", async () => {
    await expect(waitForVerified(encWith(2), 30)).resolves.toBe(false);
  });

  it("resolves false when the listener registration throws", async () => {
    const enc = {
      verificationStateListener() {
        throw new Error("controller gone");
      },
    } as unknown as EncryptionApi;
    await expect(waitForVerified(enc, 50)).resolves.toBe(false);
  });
});

describe("waitForE2eeInit", () => {
  it("returns when the init task resolves", async () => {
    const enc = {
      waitForE2eeInitializationTasks: () => Promise.resolve(),
    } as unknown as EncryptionApi;
    await waitForE2eeInit(enc, 1000); // must not hang
  });

  it("is bounded when the init task hangs or rejects", async () => {
    const hanging = {
      waitForE2eeInitializationTasks: () => new Promise<void>(() => {}),
    } as unknown as EncryptionApi;
    await waitForE2eeInit(hanging, 20);
    const rejecting = {
      waitForE2eeInitializationTasks: () => Promise.reject(new Error("boom")),
    } as unknown as EncryptionApi;
    await waitForE2eeInit(rejecting, 20);
  });
});


describe("waitForBackupEnabled / isDeviceFullyProvisioned (#15)", () => {
  function encWithBackup(initial: number) {
    const ls: ((n: number) => void)[] = [];
    let cancelled = 0;
    const enc = {
      backupStateListener(l: { onUpdate(n: number): void }) {
        ls.push((n) => l.onUpdate(n));
        l.onUpdate(initial);
        return { cancel: () => cancelled++, isFinished: () => false };
      },
    } as unknown as EncryptionApi;
    return { enc, emit: (n: number) => ls.forEach((l) => l(n)), cancelledCount: () => cancelled };
  }

  it("resolves true immediately when the replayed state is Enabled and releases the listener", async () => {
    const f = encWithBackup(4);
    await expect(waitForBackupEnabled(f.enc, 1000)).resolves.toBe(true);
    await new Promise<void>((r) => queueMicrotask(r));
    expect(f.cancelledCount()).toBe(1);
  });

  it("resolves true when Enabled arrives later, false on timeout", async () => {
    const late = encWithBackup(2); // Enabling
    const p = waitForBackupEnabled(late.enc, 1000);
    late.emit(4);
    await expect(p).resolves.toBe(true);
    const never = encWithBackup(0);
    await expect(waitForBackupEnabled(never.enc, 20)).resolves.toBe(false);
  });

  it("resolves false at once when the listener cannot be attached", async () => {
    const enc = {
      backupStateListener() {
        throw new Error("no crypto");
      },
    } as unknown as EncryptionApi;
    await expect(waitForBackupEnabled(enc, 10_000)).resolves.toBe(false);
  });

  it("isDeviceFullyProvisioned needs verified AND backup enabled", () => {
    const base = { verification: "verified", recovery: "enabled", backup: "enabled" } as const;
    expect(isDeviceFullyProvisioned(base)).toBe(true);
    expect(isDeviceFullyProvisioned({ ...base, backup: "unknown" })).toBe(false);
    expect(isDeviceFullyProvisioned({ ...base, verification: "unverified" })).toBe(false);
  });
});
