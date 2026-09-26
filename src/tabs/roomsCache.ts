/**
 * Room-list cache (stale-while-revalidate). The full room scan can take minutes
 * on large accounts, so the last completed scan's result is persisted to
 * localStorage and shown immediately on the next boot while a fresh scan runs
 * in the background.
 *
 * Safety/size rules:
 *  - The cache is keyed to a userId and NEVER served for a different user —
 *    a mismatch clears it (a cached room list is account data; it must not
 *    survive an account switch). Logout clears it too (wired in App.tsx).
 *  - Rooms can number in the thousands; we store at most ROOMS_CACHE_MAX_ROOMS
 *    and strip every field not needed to render a room row (widget `data` blobs
 *    can be arbitrarily large — only the avatar mxc URI survives).
 *  - localStorage writes/reads never throw out of this module (quota, disabled
 *    storage in private windows) — the cache is an optimization, not state.
 *
 * Pure logic + localStorage only, so it unit-tests in the node environment.
 */
import type { RoomSummary } from "../matrix/api";
import type { DiscoveredWidget } from "../widget/discovery";

export const ROOMS_CACHE_KEY = "marcade.rooms.v1";
/** Upper bound on cached rooms — keeps the JSON blob well under quota. */
export const ROOMS_CACHE_MAX_ROOMS = 2000;
/** Minimum gap between progressive (mid-scan) cache writes. */
export const ROOMS_CACHE_SAVE_INTERVAL_MS = 2000;

/** The trimmed, rendering-only widget shape that gets persisted. */
interface CachedWidget {
  widgetId: string;
  rawUrl: string;
  name?: string;
  type?: string;
  waitForIframeLoad: boolean;
  /** mxc:// icon (from the widget event's data.avatar_url), when present. */
  avatarUrl?: string;
}

interface CachedRoom {
  id: string;
  name: string;
  avatarUrl?: string;
  widgets: CachedWidget[];
}

interface RoomsCachePayload {
  userId: string;
  savedAt: number;
  rooms: CachedRoom[];
}

function stripWidget(w: DiscoveredWidget): CachedWidget {
  return {
    widgetId: w.widgetId,
    rawUrl: w.rawUrl,
    ...(w.name !== undefined ? { name: w.name } : {}),
    ...(w.type !== undefined ? { type: w.type } : {}),
    waitForIframeLoad: w.waitForIframeLoad,
    ...(w.avatarUrl !== undefined ? { avatarUrl: w.avatarUrl } : {}),
  };
}

/** Rebuild a full DiscoveredWidget from the trimmed cached shape. */
function rehydrateWidget(w: CachedWidget): DiscoveredWidget {
  return {
    widgetId: String(w.widgetId),
    rawUrl: String(w.rawUrl),
    name: typeof w.name === "string" ? w.name : undefined,
    type: typeof w.type === "string" ? w.type : undefined,
    waitForIframeLoad: w.waitForIframeLoad !== false, // same default as discovery
    avatarUrl: typeof w.avatarUrl === "string" ? w.avatarUrl : undefined,
    // The original `data` blob is deliberately NOT cached (size); nothing in
    // the rendering/open path reads it beyond the avatar surfaced above.
    data: undefined,
  };
}

/**
 * Persist the room list for `userId`, capped and stripped (see module header).
 * Call sites throttle mid-scan writes via {@link createThrottledRoomsSaver}.
 */
export function saveRoomsCache(userId: string, rooms: RoomSummary[]): void {
  if (!userId) return;
  try {
    const payload: RoomsCachePayload = {
      userId,
      savedAt: Date.now(),
      rooms: rooms.slice(0, ROOMS_CACHE_MAX_ROOMS).map((r) => ({
        id: r.id,
        name: r.name,
        ...(r.avatarUrl !== undefined ? { avatarUrl: r.avatarUrl } : {}),
        widgets: r.widgets.map(stripWidget),
      })),
    };
    localStorage.setItem(ROOMS_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Quota exceeded or storage unavailable: a half-written/oversized cache is
    // worse than none — best-effort drop whatever is there.
    try {
      localStorage.removeItem(ROOMS_CACHE_KEY);
    } catch {
      /* storage fully unavailable */
    }
  }
}

/**
 * Load the cached room list for `userId`, or null when there is none. A cache
 * saved for a DIFFERENT user (or an unparseable one) is cleared and never
 * returned — the room list must not leak across account switches.
 */
export function loadRoomsCache(userId: string): RoomSummary[] | null {
  try {
    const raw = localStorage.getItem(ROOMS_CACHE_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<RoomsCachePayload>;
    if (!p || p.userId !== userId || !Array.isArray(p.rooms)) {
      clearRoomsCache();
      return null;
    }
    const rooms: RoomSummary[] = [];
    for (const r of p.rooms) {
      if (!r || typeof r.id !== "string" || typeof r.name !== "string") continue;
      rooms.push({
        id: r.id,
        name: r.name,
        avatarUrl: typeof r.avatarUrl === "string" ? r.avatarUrl : undefined,
        widgets: Array.isArray(r.widgets)
          ? r.widgets.filter((w) => w && typeof w.widgetId === "string" && typeof w.rawUrl === "string").map(rehydrateWidget)
          : [],
      });
    }
    return rooms;
  } catch {
    // Corrupt JSON / unavailable storage — treat as no cache (and try to drop it).
    clearRoomsCache();
    return null;
  }
}

/** Drop the cached room list (logout / account switch). Never throws. */
export function clearRoomsCache(): void {
  try {
    localStorage.removeItem(ROOMS_CACHE_KEY);
  } catch {
    /* storage unavailable */
  }
}

/**
 * A save function that rate-limits progressive (mid-scan) writes to one per
 * {@link ROOMS_CACHE_SAVE_INTERVAL_MS}: the scan streams progress ~4×/s and
 * serializing thousands of rooms on every tick would burn CPU on JSON. Pass
 * `force` for the scan-complete write so the final list always lands.
 */
export function createThrottledRoomsSaver(
  userId: string,
): (rooms: RoomSummary[], force?: boolean) => void {
  let lastWrite = 0;
  return (rooms, force = false) => {
    const now = Date.now();
    if (!force && now - lastWrite < ROOMS_CACHE_SAVE_INTERVAL_MS) return;
    lastWrite = now;
    saveRoomsCache(userId, rooms);
  };
}
