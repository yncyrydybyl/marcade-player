/**
 * Unit tests for the typed auth-death error: dead sessions must be recognized
 * by TYPE, never by message text (a hostile homeserver can put arbitrary prose
 * — including "session has expired" — into response bodies that get
 * interpolated into other error messages).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AuthExpiredError,
  currentRoomState,
  isAuthExpiredError,
  joinRoom,
  myMembership,
  resolveRoom,
  roomSummaryFromState,
  type SessionInfo,
} from "./api";

describe("isAuthExpiredError", () => {
  it("recognizes the thrown class", () => {
    expect(isAuthExpiredError(new AuthExpiredError())).toBe(true);
  });

  it("recognizes a cross-realm/bundled copy via the code field", () => {
    expect(isAuthExpiredError({ code: "auth-expired", message: "…" })).toBe(true);
  });

  it("does NOT match on message text (hostile server body must not force logout)", () => {
    expect(
      isAuthExpiredError(new Error("createRoom failed: 403 Your session has expired")),
    ).toBe(false);
  });

  it("rejects null/undefined/foreign codes", () => {
    expect(isAuthExpiredError(null)).toBe(false);
    expect(isAuthExpiredError(undefined)).toBe(false);
    expect(isAuthExpiredError({ code: "other" })).toBe(false);
  });
});

describe("joinRoom", () => {
  const session = { baseUrl: "https://hs.example", userId: "@me:example.org", deviceId: "D", getToken: async () => "tok" } as unknown as SessionInfo;
  afterEach(() => vi.unstubAllGlobals());

  it("joins (or accepts the invite) over federation via the room's server", async () => {
    const fetch = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    await joinRoom(session, "!abc:other.example");
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://hs.example/_matrix/client/v3/join/!abc%3Aother.example?server_name=other.example");
    expect(init.method).toBe("POST");
  });

  it("says plainly when there is no invite", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response('{"errcode":"M_FORBIDDEN"}', { status: 403 })));
    await expect(joinRoom(session, "!abc:other.example")).rejects.toThrow(/not invited/);
  });
});

const ME = "@me:example.org";
const member = (userId: string, membership: string, ts: number, extra: Record<string, unknown> = {}) => ({
  type: "m.room.member",
  state_key: userId,
  content: { membership, ...extra },
  origin_server_ts: ts,
});
const state = (type: string, content: Record<string, unknown>) => ({ type, state_key: "", content });

describe("roomSummaryFromState — names", () => {
  it("prefers m.room.name, then the canonical alias", () => {
    const alias = state("m.room.canonical_alias", { alias: "#a:example.org" });
    expect(roomSummaryFromState([alias, state("m.room.name", { name: "Board" })], "!r", ME).name).toBe("Board");
    expect(roomSummaryFromState([alias, state("m.room.name", { name: "  " })], "!r", ME).name).toBe("#a:example.org");
  });

  it("names an unnamed DM after the other member (full /state)", () => {
    const events = [member(ME, "join", 1), member("@lena:example.org", "join", 2, { displayname: "Lena" })];
    expect(roomSummaryFromState(events, "!dm", ME).name).toBe("Lena");
  });

  it("uses the sync summary's heroes and counts", () => {
    const events = [
      member("@a:x", "join", 1, { displayname: "Alice" }),
      member("@b:x", "join", 1, { displayname: "Bob" }),
    ];
    const summary = { "m.heroes": ["@a:x", "@b:x"], "m.joined_member_count": 3 };
    expect(roomSummaryFromState(events, "!r", ME, summary).name).toBe("Alice and Bob");
    const big = { ...summary, "m.joined_member_count": 5, "m.invited_member_count": 1 };
    expect(roomSummaryFromState(events, "!r", ME, big).name).toBe("Alice and 4 others");
  });

  it("falls back to the user id when a hero's member event is missing", () => {
    const summary = { "m.heroes": ["@a:x"], "m.joined_member_count": 2 };
    expect(roomSummaryFromState([], "!r", ME, summary).name).toBe("@a:x");
  });

  it("calls a room the user is alone in empty, mentioning who left", () => {
    expect(roomSummaryFromState([member(ME, "join", 1)], "!r", ME).name).toBe("Empty room");
    const left = [member(ME, "join", 1), member("@a:x", "leave", 2, { displayname: "Alice" })];
    expect(roomSummaryFromState(left, "!r", ME).name).toBe("Empty room (was Alice)");
  });

  it("keeps the room id when the state is unknown", () => {
    expect(roomSummaryFromState([], "!r:x", ME).name).toBe("!r:x");
    expect(roomSummaryFromState([], "!r:x", ME, {}).name).toBe("!r:x");
  });

  it("never names a room after the user themself", () => {
    const summary = { "m.heroes": [ME, "@a:x"], "m.joined_member_count": 2 };
    expect(roomSummaryFromState([], "!r", ME, summary).name).toBe("@a:x");
  });
});

describe("roomSummaryFromState — avatars", () => {
  it("reads m.room.avatar and accepts only mxc:// URIs", () => {
    const named = state("m.room.name", { name: "Announcements" });
    expect(
      roomSummaryFromState([named, state("m.room.avatar", { url: "mxc://x/abc" })], "!r", ME).avatarUrl,
    ).toBe("mxc://x/abc");
    expect(
      roomSummaryFromState([named, state("m.room.avatar", { url: "https://evil.example/p.png" })], "!r", ME)
        .avatarUrl,
    ).toBeUndefined();
  });

  it("uses the other member's avatar for a 1:1 room without one", () => {
    const events = [member(ME, "join", 1), member("@a:x", "join", 2, { avatar_url: "mxc://x/alice" })];
    expect(roomSummaryFromState(events, "!dm", ME).avatarUrl).toBe("mxc://x/alice");
  });

  it("does not borrow a member avatar for a group room", () => {
    const events = [
      member(ME, "join", 1),
      member("@a:x", "join", 2, { avatar_url: "mxc://x/alice" }),
      member("@b:x", "join", 3),
    ];
    expect(roomSummaryFromState(events, "!r", ME).avatarUrl).toBeUndefined();
  });
});

describe("room version 12 ids (no server part)", () => {
  const session = { baseUrl: "https://hs.example", userId: "@me:example.org", deviceId: "D", getToken: async () => "tok" } as unknown as SessionInfo;
  const v12 = "!3rGrxSWyhTASQR13v04zc6uCNSlQhRuX3Q-5cqZu-64";
  afterEach(() => vi.unstubAllGlobals());

  it("resolveRoom joins through the link's via servers", async () => {
    expect(await resolveRoom(session, v12, ["blackpony.club"])).toEqual({ roomId: v12, via: ["blackpony.club"] });
    expect(await resolveRoom(session, "!a:hs.example", ["hs.example", "b"])).toEqual({ roomId: "!a:hs.example", via: ["hs.example", "b"] });
  });

  it("myMembership asks /joined_rooms before calling a member an outsider", async () => {
    const fetch = vi.fn(async (url: string) =>
      url.endsWith("/joined_rooms")
        ? new Response(JSON.stringify({ joined_rooms: [v12] }), { status: 200 })
        : new Response('{"errcode":"M_NOT_FOUND"}', { status: 404 }),
    );
    vi.stubGlobal("fetch", fetch);
    expect(await myMembership(session, v12)).toBe("join");
    expect(await myMembership(session, "!other")).toBe(null);
  });

  it("myMembership uses the member event when it can read it", async () => {
    const fetch = vi.fn(async () => new Response('{"membership":"invite"}', { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    expect(await myMembership(session, v12)).toBe("invite");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe("currentRoomState", () => {
  const session = { baseUrl: "https://hs.example", userId: "@me:example.org", deviceId: "D", getToken: async () => "tok" } as unknown as SessionInfo;
  afterEach(() => vi.unstubAllGlobals());
  const state = [
    { type: "m.room.power_levels", state_key: "", content: { events: { x: 0 } }, room_id: "!r" },
    { type: "m.room.member", state_key: "@a:x", content: { membership: "join" } },
    { type: "m.room.member", state_key: "@b:x", content: { membership: "leave" } },
  ];

  it("returns the current events of one type (all keys, or one), with room_id", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(state), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    const members = await currentRoomState(session, "!r", "m.room.member", null);
    expect(members.map((e) => (e as { state_key: string }).state_key)).toEqual(["@a:x", "@b:x"]);
    expect((members[0] as { room_id: string }).room_id).toBe("!r");
    expect(await currentRoomState(session, "!r", "m.room.member", "@b:x")).toHaveLength(1);
    expect(await currentRoomState(session, "!r", "m.room.power_levels", "")).toEqual([state[0]]);
  });

  it("shares one /state fetch between reads in flight", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(state), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    await Promise.all([
      currentRoomState(session, "!r", "m.room.member", null),
      currentRoomState(session, "!r", "m.room.power_levels", ""),
    ]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("throws when the server does not answer, so the pump can fall back", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 500 })));
    await expect(currentRoomState(session, "!r", "m.room.member", null)).rejects.toThrow(/500/);
  });
});
