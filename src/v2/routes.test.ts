import { describe, expect, it } from "vitest";
import { parseRoute, routePath, serverOf, viaFromSearch, withVia, type Route } from "./routes";

describe("v2 routes (ADR 0021)", () => {
  it("parses the four link shapes", () => {
    expect(parseRoute("/")).toEqual({ kind: "home" });
    expect(parseRoute("/a/de.minagawa.fingertips")).toEqual({ kind: "app", appId: "de.minagawa.fingertips" });
    expect(parseRoute("/r/%21abc%3Aexample.org")).toEqual({ kind: "room", room: "!abc:example.org" });
    expect(parseRoute("/r/%23games%3Aexample.org/w1")).toEqual({
      kind: "widget",
      room: "#games:example.org",
      widgetId: "w1",
    });
    expect(parseRoute("/r/!abc:example.org/~de.minagawa.pdf-viewer")).toEqual({
      kind: "personal",
      room: "!abc:example.org",
      appId: "de.minagawa.pdf-viewer",
    });
  });

  it("falls back to home for anything else", () => {
    for (const p of ["/x", "/a", "/a/", "/r", "/r/a/b/c", "/a/%E0%A4%A"]) {
      expect(parseRoute(p).kind).toBe("home");
    }
  });

  it("round-trips through routePath", () => {
    const routes: Route[] = [
      { kind: "home" },
      { kind: "app", appId: "!space:server.org" },
      { kind: "room", room: "#room:server.org" },
      { kind: "widget", room: "!r:s.org", widgetId: "a b/c" },
      { kind: "personal", room: "!r:s.org", appId: "x.y" },
    ];
    for (const r of routes) expect(parseRoute(routePath(r))).toEqual(r);
  });

  it("finds the server of ids and aliases", () => {
    expect(serverOf("!abc:example.org")).toBe("example.org");
    expect(serverOf("#a:b.c:8448")).toBe("b.c:8448");
    expect(serverOf("!roomv12id")).toBeNull();
  });
});

describe("via for room version 12 ids (no server part)", () => {
  const v12 = "!3rGrxSWyhTASQR13v04zc6uCNSlQhRuX3Q-5cqZu-64";
  it("adds ?via= only to a link whose room id has no server", () => {
    expect(withVia(`https://p.example/r/${v12}`, v12, "marcade.app")).toBe(`https://p.example/r/${v12}?via=marcade.app`);
    expect(withVia("https://p.example/r/x", "!old:hs.example", "marcade.app")).toBe("https://p.example/r/x");
    expect(withVia("https://p.example/r/x", "#a:hs.example", "marcade.app")).toBe("https://p.example/r/x");
    expect(withVia("https://p.example/r/x", v12, null)).toBe("https://p.example/r/x");
  });
  it("keeps other query parameters", () => {
    expect(withVia(`https://p.example/r/w?by=mira`, v12, "hs")).toBe("https://p.example/r/w?by=mira&via=hs");
  });
  it("reads the via servers back from a link", () => {
    expect(viaFromSearch("?via=a.example&by=x&via=b.example")).toEqual(["a.example", "b.example"]);
    expect(viaFromSearch("")).toEqual([]);
  });
});
