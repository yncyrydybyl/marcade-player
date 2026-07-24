/**
 * Sync + room access. The widget driver operates on a synced Room handle, so we
 * start the sliding-sync service and wait for the target room to be known.
 */

export async function startSync(client: any): Promise<any> {
  const sync = await client.syncService().finish();
  await sync.start();
  return sync;
}

/** Poll getRoom until the room is known to the client, or time out. */
export async function getRoomWhenReady(
  client: any,
  roomId: string,
  timeoutMs = 30_000,
): Promise<any> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const room = client.getRoom(roomId);
    if (room) return room;
    if (Date.now() > deadline) throw new Error(`room ${roomId} not synced within ${timeoutMs}ms`);
    await new Promise((r) => setTimeout(r, 500));
  }
}
