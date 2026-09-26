import { describe, expect, it } from "vitest";
import { HomeserverDiscoveryError, discoverHomeserver } from "./wellKnown";

/** Fake fetch: a map from URL to (status, body) — anything else is a network error. */
function fakeFetch(routes: Record<string, { status?: number; body?: unknown }>) {
  const calls: string[] = [];
  const fn = async (url: string): Promise<Response> => {
    calls.push(url);
    const r = routes[url];
    if (!r) throw new TypeError("Failed to fetch");
    return {
      ok: (r.status ?? 200) < 300,
      status: r.status ?? 200,
      json: async () => r.body,
    } as unknown as Response;
  };
  return { fn, calls };
}

const VERSIONS = { versions: ["v1.11"] };

describe("discoverHomeserver", () => {
  it("follows a server name's well-known to the API host", async () => {
    const f = fakeFetch({
      "https://blackpony.club/.well-known/matrix/client": {
        body: { "m.homeserver": { base_url: "https://matrix.blackpony.club/" } },
      },
      "https://matrix.blackpony.club/_matrix/client/versions": { body: VERSIONS },
    });
    await expect(discoverHomeserver("blackpony.club", f.fn)).resolves.toEqual({
      baseUrl: "https://matrix.blackpony.club",
      via: "well-known",
    });
  });

  it("falls back to the origin when well-known is missing or broken", async () => {
    const f = fakeFetch({
      "https://matrix.blackpony.club/.well-known/matrix/client": { status: 503 },
      "https://matrix.blackpony.club/_matrix/client/versions": { body: VERSIONS },
    });
    await expect(discoverHomeserver("matrix.blackpony.club", f.fn)).resolves.toEqual({
      baseUrl: "https://matrix.blackpony.club",
      via: "direct",
    });
    // A network/CORS failure on well-known is treated the same way.
    const g = fakeFetch({ "https://hs.example/_matrix/client/versions": { body: VERSIONS } });
    await expect(discoverHomeserver("https://hs.example/", g.fn)).resolves.toMatchObject({ via: "direct" });
  });

  it("rejects when nothing answers as a homeserver", async () => {
    const f = fakeFetch({});
    await expect(discoverHomeserver("nope.example", f.fn)).rejects.toBeInstanceOf(HomeserverDiscoveryError);
    await expect(discoverHomeserver("nope.example", f.fn)).rejects.toThrow(/Couldn’t find a Matrix homeserver/);
  });

  it("explains a well-known that points at a dead API host", async () => {
    const f = fakeFetch({
      "https://x.example/.well-known/matrix/client": { body: { "m.homeserver": { base_url: "https://dead.example" } } },
    });
    await expect(discoverHomeserver("x.example", f.fn)).rejects.toThrow(/points to https:\/\/dead\.example/);
  });

  it("rejects empty input without touching the network", async () => {
    const f = fakeFetch({});
    await expect(discoverHomeserver("   ", f.fn)).rejects.toThrow(/Enter a homeserver/);
    expect(f.calls).toEqual([]);
  });
});
