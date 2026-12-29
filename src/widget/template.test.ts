import { describe, expect, it } from "vitest";
import { browserLanguage, resolveWidgetUrl, substituteWidgetUrl, templateValues } from "./template";

const ctx = {
  widgetId: "w1",
  userId: "@alice:ess.test",
  roomId: "!room:ess.test",
  deviceId: "DEV123",
  baseUrl: "https://synapse.ess.test",
};

describe("substituteWidgetUrl", () => {
  it("substitutes the Element/spec placeholders expenses-matrix-widget uses", () => {
    const raw =
      "https://widget.example/#/?widgetId=$matrix_widget_id&userId=$matrix_user_id" +
      "&roomId=$matrix_room_id&baseUrl=$org.matrix.msc4039.matrix_base_url" +
      "&deviceId=$org.matrix.msc3819.matrix_device_id";
    const out = resolveWidgetUrl(raw, ctx);
    expect(out).toContain("widgetId=w1");
    expect(out).toContain("userId=%40alice%3Aess.test"); // url-encoded
    // encodeURIComponent leaves '!' unescaped (as Element does), only ':' → %3A
    expect(out).toContain("roomId=!room%3Aess.test");
    expect(out).toContain("baseUrl=https%3A%2F%2Fsynapse.ess.test");
    expect(out).toContain("deviceId=DEV123");
    expect(out).not.toContain("$matrix");
    expect(out).not.toContain("$org.matrix");
  });

  it("resolves dotted MSC keys before their prefix (longest match)", () => {
    const v = templateValues(ctx);
    // The dotted key must win over any hypothetical bare prefix.
    expect(substituteWidgetUrl("x=$org.matrix.msc3819.matrix_device_id", v)).toBe(
      "x=DEV123",
    );
  });

  it("leaves unknown placeholders untouched (useful for probe mode)", () => {
    expect(substituteWidgetUrl("a=$totally_unknown", templateValues(ctx))).toBe(
      "a=$totally_unknown",
    );
  });

  it("keeps trailing path after a matched key", () => {
    // token = matrix_user_id + no suffix; ensure adjacent text is preserved
    expect(substituteWidgetUrl("u=$matrix_user_id&x=1", templateValues(ctx))).toContain(
      "&x=1",
    );
  });
});

describe("client language and theme", () => {
  it("passes the user's language and theme into the template", () => {
    const raw = "https://w.example/?lang=$org.matrix.msc2873.client_language&theme=$org.matrix.msc2873.client_theme";
    const out = resolveWidgetUrl(raw, { ...ctx, clientLanguage: "de-DE", clientTheme: "light" });
    expect(out).toBe("https://w.example/?lang=de-DE&theme=light");
  });

  it("browserLanguage takes the first preferred language, then navigator.language, then en", () => {
    expect(browserLanguage({ languages: ["de-DE", "en"], language: "en-US" })).toBe("de-DE");
    expect(browserLanguage({ languages: [], language: "fr" })).toBe("fr");
    expect(browserLanguage({})).toBe("en");
  });
});
