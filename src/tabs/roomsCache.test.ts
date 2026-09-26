/**
 * Unit tests for the room-list cache (stale-while-revalidate): user scoping,
 * shape stripping, the size cap, storage-failure tolerance, and the throttled
 * mid-scan saver.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RoomSummary } from "../matrix/api";
import {
  ROOMS_CACHE_KEY,
  ROOMS_CACHE_MAX_ROOMS,
  ROOMS_CACHE_SAVE_INTERVAL_MS,
  clearRoomsCache,
  createThrottledRoomsSaver,
  loadRoomsCache,
  saveRoomsCache,
} from "./roomsCache";

/** Minimal in-memory localStorage for the node test environment. */
function installLocalStorage(): Map<string, string> {
  const store = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
  };
  return store;
}

function room(id: string, over: Partial<RoomSummary> = {}): RoomSummary {
  return { id, name: `Room ${id}`, widgets: [], ...over };
}

describe("saveRoomsCache / loadRoomsCache", () => {
  let store: Map<string, string>;
  beforeEach(() => {
    store = installLocalStorage();
  });
  afterEach(() => {
    delete (globalThis as any).localStorage;
  });

  it("round-trips a room list for the same user", () => {
    const rooms = [
      room("!a:hs", {
        widgets: [
          {
            widgetId: "w1",
            rawUrl: "https://widget.example/",
            name: "Board",
            type: "m.custom",
            waitForIframeLoad: false,
            avatarUrl: "mxc://hs/abc",
          },
        ],
      }),
      room("!b:hs", { avatarUrl: "mxc://hs/roomavatar" }),
    ];
    saveRoomsCache("@u:hs", rooms);
    const loaded = loadRoomsCache("@u:hs")!;
    expect(loaded).toHaveLength(2);
    expect(loaded[0].id).toBe("!a:hs");
    expect(loaded[0].widgets[0]).toMatchObject({
      widgetId: "w1",
      rawUrl: "https://widget.example/",
      name: "Board",
      waitForIframeLoad: false,
      avatarUrl: "mxc://hs/abc",
    });
    expect(loaded[1].avatarUrl).toBe("mxc://hs/roomavatar");
  });

  it("stamps userId + savedAt into the persisted payload", () => {
    saveRoomsCache("@u:hs", [room("!a:hs")]);
    const p = JSON.parse(store.get(ROOMS_CACHE_KEY)!);
    expect(p.userId).toBe("@u:hs");
    expect(typeof p.savedAt).toBe("number");
  });

  it("NEVER serves another user's cache — and clears it on mismatch", () => {
    saveRoomsCache("@alice:hs", [room("!a:hs")]);
    expect(loadRoomsCache("@bob:hs")).toBeNull();
    expect(store.has(ROOMS_CACHE_KEY)).toBe(false); // cleared, not just hidden
  });

  it("strips widget `data` blobs (only the avatar mxc survives)", () => {
    saveRoomsCache("@u:hs", [
      room("!a:hs", {
        widgets: [
          {
            widgetId: "w1",
            rawUrl: "https://x/",
            waitForIframeLoad: true,
            avatarUrl: "mxc://hs/icon",
            data: { huge: "x".repeat(1000), avatar_url: "mxc://hs/icon" },
          },
        ],
      }),
    ]);
    expect(store.get(ROOMS_CACHE_KEY)!).not.toContain("huge");
    const w = loadRoomsCache("@u:hs")![0].widgets[0];
    expect(w.data).toBeUndefined();
    expect(w.avatarUrl).toBe("mxc://hs/icon");
  });

  it("caps the stored list at ROOMS_CACHE_MAX_ROOMS", () => {
    const many = Array.from({ length: ROOMS_CACHE_MAX_ROOMS + 5 }, (_, i) => room(`!r${i}:hs`));
    saveRoomsCache("@u:hs", many);
    expect(loadRoomsCache("@u:hs")).toHaveLength(ROOMS_CACHE_MAX_ROOMS);
  });

  it("returns null when nothing is cached", () => {
    expect(loadRoomsCache("@u:hs")).toBeNull();
  });

  it("treats corrupt JSON as no cache and drops it", () => {
    store.set(ROOMS_CACHE_KEY, "{not json");
    expect(loadRoomsCache("@u:hs")).toBeNull();
    expect(store.has(ROOMS_CACHE_KEY)).toBe(false);
  });

  it("skips malformed room entries instead of failing the whole load", () => {
    store.set(
      ROOMS_CACHE_KEY,
      JSON.stringify({
        userId: "@u:hs",
        savedAt: 1,
        rooms: [{ id: "!ok:hs", name: "Ok", widgets: [] }, { name: "no id" }, null],
      }),
    );
    const loaded = loadRoomsCache("@u:hs")!;
    expect(loaded.map((r) => r.id)).toEqual(["!ok:hs"]);
  });

  it("never throws on storage failure (quota) — and drops a stale cache", () => {
    (globalThis as any).localStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: vi.fn(),
    };
    expect(() => saveRoomsCache("@u:hs", [room("!a:hs")])).not.toThrow();
    expect((globalThis as any).localStorage.removeItem).toHaveBeenCalledWith(ROOMS_CACHE_KEY);
  });

  it("clearRoomsCache removes the entry and never throws", () => {
    saveRoomsCache("@u:hs", [room("!a:hs")]);
    clearRoomsCache();
    expect(store.has(ROOMS_CACHE_KEY)).toBe(false);
    delete (globalThis as any).localStorage;
    expect(() => clearRoomsCache()).not.toThrow();
    installLocalStorage(); // restore for afterEach symmetry
  });
});

describe("createThrottledRoomsSaver", () => {
  let store: Map<string, string>;
  beforeEach(() => {
    store = installLocalStorage();
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
  });
  afterEach(() => {
    vi.useRealTimers();
    delete (globalThis as any).localStorage;
  });

  const savedIds = () =>
    (JSON.parse(store.get(ROOMS_CACHE_KEY)!) as { rooms: { id: string }[] }).rooms.map((r) => r.id);

  it("writes at most once per interval during progressive updates", () => {
    const save = createThrottledRoomsSaver("@u:hs");
    save([room("!a:hs")]);
    expect(savedIds()).toEqual(["!a:hs"]);
    save([room("!a:hs"), room("!b:hs")]); // within the interval → dropped
    expect(savedIds()).toEqual(["!a:hs"]);
    vi.setSystemTime(1_000_000 + ROOMS_CACHE_SAVE_INTERVAL_MS);
    save([room("!a:hs"), room("!b:hs"), room("!c:hs")]);
    expect(savedIds()).toEqual(["!a:hs", "!b:hs", "!c:hs"]);
  });

  it("force-writes the scan-complete result regardless of the interval", () => {
    const save = createThrottledRoomsSaver("@u:hs");
    save([room("!a:hs")]);
    save([room("!a:hs"), room("!b:hs")], true);
    expect(savedIds()).toEqual(["!a:hs", "!b:hs"]);
  });
});
