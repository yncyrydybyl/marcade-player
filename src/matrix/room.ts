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
 * Start the sliding-sync service and cache it on the client so callers that need
 * the running `RoomListService` (for per-room subscriptions) can reach it. Repeat
 * calls reuse the same running service instead of building a second one.
 */
export async function startSync(client: any): Promise<any> {
  if (client.__mcSync) return client.__mcSync;
  const sync = await client.syncService().finish();
  await sync.start();
  client.__mcSync = sync;
  return sync;
}

/** The running SyncService for this client, if `startSync` has been called. */
function syncOf(client: any): any {
  return client.__mcSync ?? null;
}

/**
 * Subscribe the sliding sync to a single room so the server sends it right away,
 * regardless of where it sorts in the (possibly huge) room list. Best-effort:
 * needs a running SyncService; never throws.
 */
export async function subscribeToRoom(client: any, roomId: string): Promise<void> {
  try {
    const sync = syncOf(client);
    if (!sync) return;
    await sync.roomListService().subscribeToRooms([roomId]);
  } catch {
    /* subscription is an optimization; fall back to awaiting/polling */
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
      if (room) return room;
    } catch {
      /* fall through to the poll with whatever time remains */
    }
  }

  // Fallback: poll getRoom until known or the deadline passes.
  for (;;) {
    const room = client.getRoom(roomId);
    if (room) return room;
    if (Date.now() > deadline) throw new Error(`room ${roomId} not synced within ${timeoutMs}ms`);
    await new Promise((r) => setTimeout(r, 500));
  }
}
