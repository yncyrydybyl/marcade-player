import { describe, expect, it } from "vitest";
import { parseRoomWidgets, parseWidgetEvent } from "./discovery";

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
