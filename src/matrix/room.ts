/**
 * Sync + room access. The widget driver operates on a synced Room handle, so we
 * start the sliding-sync service and wait for the target room to be known.
 *
 * On large accounts (thousands of rooms) a freshly created/opened room can take a
 * long time to fall inside the default sliding-sync window, so a naive
 * `getRoom` poll times out (the "room … not synced within 30000ms" symptom on
 * @yan's 3358-room account). We fix that by explicitly SUBSCRIBING to the exact
 * room via the RoomListService, then awaiting its remote echo — which surfaces
 * that one room immediately, independent of the full room-list catch-up.
 */

/**
 * The running SyncService, kept both on the client and at module scope. Some FFI
 * objects don't reliably retain ad-hoc properties across JS wrappers, so the
 * module-level handle is the dependable one (Marcade runs a single client).
 */
let runningSync: any = null;
let syncPromise: Promise<any> | null = null;
/** The client the running service belongs to: a new client (another account) gets its own. */
let syncClient: any = null;
let stateHandle: any = null;
let restartTimer: ReturnType<typeof setTimeout> | null = null;
let restartDelay = 1_000;

// SyncServiceState is a plain TS enum (Idle, Running, Terminated, Error, Offline).
const STATE_NAMES = ["idle", "running", "terminated", "error", "offline"];
let syncState = "not started";
let syncError = "";

/** Where sync stands, for error messages and reports: "running", "error: …", "not started". */
export function syncStatus(): string {
  return syncError ? `${syncState}: ${syncError}` : syncState;
}

/** Forget the service of a previous client (stop it best-effort). */
function resetSync(): void {
  if (restartTimer) clearTimeout(restartTimer);
  restartTimer = null;
  try {
    stateHandle?.cancel?.();
  } catch {
    /* ignore */
  }
  stateHandle = null;
  const old = runningSync;
  runningSync = null;
  syncPromise = null;
  syncState = "not started";
  syncError = "";
  restartDelay = 1_000;
  if (old) void Promise.resolve(old.stop?.()).catch(() => {});
}

/**
 * A sync service that stopped on an error stays stopped: no room ever arrives and
 * every room wait times out (the guest-on-a-phone "not synced within 30000ms").
 * Restart it, backing off to 30 s. Offline mode covers a lost network on its own.
 */
function scheduleRestart(sync: any): void {
  if (restartTimer || runningSync !== sync) return;
  const delay = restartDelay;
  restartDelay = Math.min(restartDelay * 2, 30_000);
  restartTimer = setTimeout(() => {
    restartTimer = null;
    if (runningSync !== sync) return;
    console.debug("[room] restarting sync after", syncState);
    sync.start().catch((e: unknown) => {
      syncError = String((e as Error)?.message ?? e);
      scheduleRestart(sync);
    });
  }, delay);
}

/**
 * Start the sliding-sync service (once per client) and remember it so callers that
 * need the running `RoomListService` (for per-room subscriptions) can reach it.
 *
 * Concurrent callers (the critical-path effect fires one, opening a widget fires
 * another) MUST share the same in-flight start — otherwise the second builds a
 * second SyncService, its `start()` throws, and the running service is never
 * recorded, so per-room subscriptions silently no-op ("no running SyncService").
 * We dedupe on the promise, not just the resolved value.
 */
export async function startSync(client: any): Promise<any> {
  if (client && syncClient !== client) {
    if (syncClient) console.debug("[room] new client: dropping the previous sync service");
    resetSync();
    syncClient = client;
  }
  if (runningSync) return runningSync;
  if (syncPromise) return syncPromise;
  syncState = "starting";
  syncError = "";
  syncPromise = (async () => {
    let builder = client.syncService();
    if (typeof builder.withOfflineMode === "function") builder = builder.withOfflineMode();
    const sync = await builder.finish();
    if (typeof sync.state === "function") {
      stateHandle = sync.state({
        onUpdate: (s: number) => {
          syncState = STATE_NAMES[s] ?? String(s);
          console.debug("[room] sync state:", syncState);
          if (syncState === "running") {
            syncError = "";
            restartDelay = 1_000;
          } else if (syncState === "error" || syncState === "terminated") {
            scheduleRestart(sync);
          }
        },
      });
    }
    await sync.start();
    runningSync = sync;
    return sync;
  })();
  try {
    return await syncPromise;
  } catch (e) {
    const error = String((e as Error)?.message ?? e);
    console.debug("[room] startSync failed:", error);
    resetSync(); // allow a later retry to rebuild
    syncState = "failed to start";
    syncError = error;
    throw e;
  }
}

/**
 * Subscribe the sliding sync to a single room so the server sends it right away,
 * regardless of where it sorts in the (possibly huge) room list. Best-effort.
 */
export async function subscribeToRoom(client: any, roomId: string): Promise<void> {
  try {
    // Prefer the started service; if a start is still in flight, wait for it.
    let sync = runningSync;
    if (!sync && syncPromise) sync = await syncPromise.catch(() => null);
    if (!sync && client) { try { await startSync(client); sync = runningSync; } catch { /* ignore */ } }
    if (!sync) {
      console.debug("[room] no running SyncService to subscribe with");
      return;
    }
    await sync.roomListService().subscribeToRooms([roomId]);
    console.debug("[room] subscribed to", roomId);
  } catch (e) {
    console.debug("[room] subscribeToRooms failed:", String((e as Error)?.message ?? e));
  }
}

/** Reject `p` if it hasn't settled within `ms`. */
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout")), ms);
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

/**
 * Resolve a synced Room handle for `roomId`, fast even on large accounts.
 *
 * Strategy: subscribe to the exact room (so sliding sync delivers it now), then
 * `awaitRoomRemoteEcho` — the SDK's "wait until this room is at least partially
 * synced" primitive — bounded by `timeoutMs`. Falls back to a `getRoom` poll if
 * the echo path is unavailable (older bindings) or errors.
 */
export async function getRoomWhenReady(
  client: any,
  roomId: string,
  timeoutMs = 30_000,
): Promise<any> {
  const deadline = Date.now() + timeoutMs;

  // Fast path: subscribe to just this room, then await its remote echo.
  await subscribeToRoom(client, roomId);
  if (typeof client.awaitRoomRemoteEcho === "function") {
    try {
      const room = await withTimeout(client.awaitRoomRemoteEcho(roomId), timeoutMs);
      if (room) {
        console.debug("[room] awaitRoomRemoteEcho resolved for", roomId);
        return room;
      }
    } catch (e) {
      console.debug("[room] awaitRoomRemoteEcho fell through:", String((e as Error)?.message ?? e));
    }
  }

  // Fallback: poll getRoom until known or the deadline passes.
  for (;;) {
    const room = client.getRoom(roomId);
    if (room) return room;
    if (Date.now() > deadline) throw new Error(`room ${roomId} not synced within ${timeoutMs}ms (sync ${syncStatus()})`);
    await new Promise((r) => setTimeout(r, 500));
  }
}
