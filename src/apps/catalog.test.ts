import { describe, expect, it } from "vitest";
import { ensureWidgetTemplate, STORE_URL_TEMPLATE } from "./catalog";

describe("ensureWidgetTemplate", () => {
  it("appends the toolkit template to a bare hosted-bundle URL", () => {
    const out = ensureWidgetTemplate("https://marcade.store/apps/net.nordeck.neoboard/latest/");
    expect(out).toBe("https://marcade.store/apps/net.nordeck.neoboard/latest/" + STORE_URL_TEMPLATE);
    expect(out).toContain("matrix_user_id=$matrix_user_id");
    expect(out).toContain("matrix_widget_id=$matrix_widget_id");
  });

  it("does NOT include a bare widgetId= (the client appends it; a duplicate breaks the toolkit)", () => {
    // A `widgetId` here plus the client's appended one yields an array in the
    // widget's query parser → 'Missing parameter widgetId'. Keep it out.
    expect(STORE_URL_TEMPLATE).not.toMatch(/[?&]widgetId=/);
  });

  it("adds a missing trailing slash before the template", () => {
    const out = ensureWidgetTemplate("https://marcade.store/apps/net.nordeck.neoboard/latest");
    expect(out).toBe("https://marcade.store/apps/net.nordeck.neoboard/latest/" + STORE_URL_TEMPLATE);
  });

  it("leaves a URL that already carries a query untouched", () => {
    const url = "https://x.example/?widgetId=$matrix_widget_id&matrix_user_id=$matrix_user_id";
    expect(ensureWidgetTemplate(url)).toBe(url);
  });

  it("leaves a hash-routed template untouched", () => {
    const url = "https://x.example/#/?theme=$org.matrix.msc2873.client_theme";
    expect(ensureWidgetTemplate(url)).toBe(url);
  });

  it("leaves a URL with $-placeholders untouched", () => {
    const url = "https://x.example/room/$matrix_room_id";
    expect(ensureWidgetTemplate(url)).toBe(url);
  });

  it("is a no-op on an empty string", () => {
    expect(ensureWidgetTemplate("")).toBe("");
  });
});

describe("catalogAppForWidget", () => {
  it("matches by URL origin, then by event type, else undefined", async () => {
    const { catalogAppForWidget, CATALOG } = await import("./catalog");
    const hosted = CATALOG.find((a) => !a.custom && /^https:/.test(a.url))!;
    const origin = new URL(hosted.url).origin;
    expect(catalogAppForWidget({ rawUrl: `${origin}/#/?widgetId=$matrix_widget_id` })?.id).toBe(hosted.id);
    // A widget-specific type is evidence; the generic "m.custom" is not.
    const typed = CATALOG.find((a) => a.type === "m.etherpad")!;
    expect(catalogAppForWidget({ rawUrl: "https://unknown.example/", type: typed.type })?.id).toBe(typed.id);
    expect(catalogAppForWidget({ rawUrl: "https://unknown.example/", type: "m.custom" })).toBeUndefined();
    expect(catalogAppForWidget({ rawUrl: "https://unknown.example/", type: "x.nope" })).toBeUndefined();
    expect(catalogAppForWidget({ rawUrl: "not a url" })).toBeUndefined();
  });
});
