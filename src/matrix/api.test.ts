/**
 * Unit tests for the typed auth-death error: dead sessions must be recognized
 * by TYPE, never by message text (a hostile homeserver can put arbitrary prose
 * — including "session has expired" — into response bodies that get
 * interpolated into other error messages).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthExpiredError, isAuthExpiredError, joinRoom, type SessionInfo } from "./api";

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
