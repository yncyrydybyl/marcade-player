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
    // An app on its own origin (marcade.store apps are matched by path, below).
    const hosted = CATALOG.find((a) => !a.custom && /^https:/.test(a.url) && !a.url.includes("/apps/"))!;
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

describe("marcade.store apps", () => {
  it("tells apps on marcade.store apart by their /apps/<id>/ path", async () => {
    const { catalogAppForWidget } = await import("./catalog");
    expect(catalogAppForWidget({ rawUrl: "https://marcade.store/apps/io.element.call/0.28.2/#?roomId=$matrix_room_id" })?.id)
      .toBe("io.element.call");
    expect(catalogAppForWidget({ rawUrl: "https://marcade.store/apps/net.nordeck.poll/latest/?theme=x" })?.id)
      .toBe("net.nordeck.poll");
    expect(catalogAppForWidget({ rawUrl: "https://marcade.store/apps/de.unknown.app/latest/" })).toBeUndefined();
  });

  it("keeps the store entry's own URL template (Element Call's fragment)", async () => {
    const { fetchStoreCatalog, storeUrlSuffix, STORE_URL_TEMPLATE } = await import("./catalog");
    expect(storeUrlSuffix("https://marcade.store/apps/io.element.call/0.28.2/#?roomId=$matrix_room_id")).toBe(
      "#?roomId=$matrix_room_id",
    );
    expect(storeUrlSuffix("https://marcade.store/apps/net.nordeck.poll/1.0.0/")).toBe("");
    expect(storeUrlSuffix(undefined)).toBe("");

    const widgets = [
      {
        id: "io.element.call",
        name: "Element Call",
        hosted: true,
        app_url: "https://marcade.store/apps/io.element.call/latest/",
        add_widget_url: "https://marcade.store/apps/io.element.call/0.28.2/#?roomId=$matrix_room_id&userId=$matrix_user_id",
      },
      { id: "net.nordeck.poll", name: "Poll", hosted: true, app_url: "https://marcade.store/apps/net.nordeck.poll/latest/" },
      { id: "x.not.hosted", name: "Nope", hosted: false },
    ];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response(JSON.stringify({ widgets }))) as typeof fetch;
    try {
      const apps = await fetchStoreCatalog();
      expect(apps.map((a) => a.id)).toEqual(["io.element.call", "net.nordeck.poll"]);
      expect(apps[0]!.url).toBe("https://marcade.store/apps/io.element.call/latest/#?roomId=$matrix_room_id&userId=$matrix_user_id");
      expect(apps[1]!.url).toBe("https://marcade.store/apps/net.nordeck.poll/latest/" + STORE_URL_TEMPLATE);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("the live entry replaces the static fallback with the same id; no placeholders remain", async () => {
    const { CATALOG, mergeCatalog } = await import("./catalog");
    expect(CATALOG.filter((a) => a.url.includes(".example"))).toEqual([]);
    const live = { ...CATALOG.find((a) => a.id === "io.element.call")!, tagline: "live" };
    const merged = mergeCatalog([live]);
    expect(merged.filter((a) => a.id === "io.element.call")).toEqual([live]);
    expect(merged.some((a) => a.id === "custom")).toBe(true);
  });
});
