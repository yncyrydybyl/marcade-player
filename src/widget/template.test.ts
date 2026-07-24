import { describe, expect, it } from "vitest";
import { resolveWidgetUrl, substituteWidgetUrl, templateValues } from "./template";

const ctx = {
  widgetId: "w1",
  userId: "@alice:ess.localhost",
  roomId: "!room:ess.localhost",
  deviceId: "DEV123",
  baseUrl: "https://synapse.ess.localhost",
};

describe("substituteWidgetUrl", () => {
  it("substitutes the Element/spec placeholders expenses-matrix-widget uses", () => {
    const raw =
      "https://widget.example/#/?widgetId=$matrix_widget_id&userId=$matrix_user_id" +
      "&roomId=$matrix_room_id&baseUrl=$org.matrix.msc4039.matrix_base_url" +
      "&deviceId=$org.matrix.msc3819.matrix_device_id";
    const out = resolveWidgetUrl(raw, ctx);
    expect(out).toContain("widgetId=w1");
    expect(out).toContain("userId=%40alice%3Aess.localhost"); // url-encoded
    // encodeURIComponent leaves '!' unescaped (as Element does), only ':' → %3A
    expect(out).toContain("roomId=!room%3Aess.localhost");
    expect(out).toContain("baseUrl=https%3A%2F%2Fsynapse.ess.localhost");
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
