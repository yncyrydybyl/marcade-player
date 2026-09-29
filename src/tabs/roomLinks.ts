/**
 * Links that open a room in another Matrix client (pure, unit-tested).
 *
 * - `matrixTo`: https://matrix.to/#/<roomId>?via=<server> — the universal web
 *   permalink; matrix.to shows a client chooser (Element Web/Desktop/X, …).
 * - `matrixUri`: matrix:roomid/<id without "!">?via=<server> (MSC2312) — handled
 *   directly by installed clients that registered the `matrix:` scheme.
 *
 * `via` is the room ID's own server: without a `via` many clients can't route
 * a bare room ID, and the server that minted the ID is always a valid hint.
 */
export interface RoomLinks {
  matrixTo: string;
  matrixUri: string;
  via: string;
}

export function roomLinks(roomId: string): RoomLinks | null {
  const m = /^!([^:]+):(.+)$/.exec(roomId);
  if (!m) return null;
  const [, local, via] = m;
  const q = `?via=${encodeURIComponent(via)}`;
  return {
    // matrix.to accepts the raw room ID (that's what Element produces).
    matrixTo: `https://matrix.to/#/${roomId}${q}`,
    matrixUri: `matrix:roomid/${encodeURIComponent(local)}:${encodeURIComponent(via)}${q}`,
    via,
  };
}
