import { describe, expect, it } from "vitest";
import { parseRoomWidgets, parseWidgetEvent, widgetDisplayName } from "./discovery";

describe("parseWidgetEvent", () => {
  it("parses a modern m.widget content", () => {
    const w = parseWidgetEvent("w1", {
      url: "https://x/#/?id=$matrix_widget_id",
      type: "m.custom",
      name: "Expenses",
    });
    expect(w).toEqual({
      widgetId: "w1",
      rawUrl: "https://x/#/?id=$matrix_widget_id",
      name: "Expenses",
      type: "m.custom",
      waitForIframeLoad: true,
      data: undefined,
    });
  });

  it("unwraps legacy im.vector.modular.widgets nesting under `widget`", () => {
    const w = parseWidgetEvent("w2", { widget: { url: "https://y", name: "Board" } });
    expect(w?.rawUrl).toBe("https://y");
    expect(w?.name).toBe("Board");
  });

  it("treats a urlless (removed/redacted) widget as inactive", () => {
    expect(parseWidgetEvent("w3", {})).toBeNull();
    expect(parseWidgetEvent("w3", { url: "" })).toBeNull();
  });

  it("honours waitForIframeLoad=false", () => {
    const w = parseWidgetEvent("w4", { url: "https://z", waitForIframeLoad: false });
    expect(w?.waitForIframeLoad).toBe(false);
  });

  it("surfaces data.avatar_url — mxc URIs only", () => {
    const w = parseWidgetEvent("w5", {
      url: "https://z",
      data: { avatar_url: "mxc://hs.example/abc123" },
    });
    expect(w?.avatarUrl).toBe("mxc://hs.example/abc123");
    // http(s) values must NOT pass through (arbitrary-URL smuggling via state).
    const bad = parseWidgetEvent("w6", {
      url: "https://z",
      data: { avatar_url: "https://evil.example/pixel.png" },
    });
    expect(bad?.avatarUrl).toBeUndefined();
  });
});

describe("parseRoomWidgets", () => {
  it("collects only active widgets from a batch", () => {
    const out = parseRoomWidgets([
      { stateKey: "a", content: { url: "https://a" } },
      { stateKey: "b", content: {} },
      { stateKey: "c", content: { widget: { url: "https://c" } } },
    ]);
    expect(out.map((w) => w.widgetId)).toEqual(["a", "c"]);
  });
});

describe("widgetDisplayName", () => {
  const base = { widgetId: "!room%3Ax_%40u%3Ax_1793841068764", rawUrl: "https://apps.example.org/w/?a=$matrix_room_id" };

  it("uses the event's name, then data.title", () => {
    expect(widgetDisplayName({ ...base, name: "webxdc apps", data: { title: "T" } })).toBe("webxdc apps");
    expect(widgetDisplayName({ ...base, name: "  ", data: { title: "Board" } })).toBe("Board");
  });

  it("then the caller's fallback, then the URL host — never the raw widget id", () => {
    expect(widgetDisplayName(base, "NeoBoard")).toBe("NeoBoard");
    expect(widgetDisplayName({ ...base, data: { title: 42 } })).toBe("apps.example.org");
  });

  it("falls back to the id only when nothing else is known", () => {
    expect(widgetDisplayName({ ...base, rawUrl: "$template_only" })).toBe(base.widgetId);
  });
});
