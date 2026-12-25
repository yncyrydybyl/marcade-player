import { describe, expect, it } from "vitest";
import { parseRoute, routePath, serverOf, type Route } from "./routes";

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
