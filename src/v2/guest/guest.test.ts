import { describe, expect, it } from "vitest";
import { appIdOfWidget, b64url, CabinetError, guestErrorText, inviterFromLocation, rollName, withInviter } from "./guest";

describe("guest helpers", () => {
  it("rolls playful names with an emoji", () => {
    const r = rollName(() => 0);
    expect(r).toEqual({ name: "Wobbly Otter", emoji: "🦦" });
    const last = rollName(() => 0.9999);
    expect(last.name.split(" ")).toHaveLength(2);
  });

  it("encodes base64url without padding", () => {
    expect(b64url(new Uint8Array([251, 255, 191]))).toBe("-_-_");
    expect(b64url(new Uint8Array([1]))).toBe("AQ");
  });

  it("explains rate limits in minutes", () => {
    expect(guestErrorText(new CabinetError(429, "CAB_LIMITED", "x", 90_000))).toMatch(/about 2 minutes/);
    expect(guestErrorText(new TypeError("Failed to fetch"))).toMatch(/connection/);
  });

  it("never says guest in its error texts", () => {
    expect(guestErrorText(new CabinetError(429, "CAB_LIMITED", "x", 90_000))).not.toMatch(/guest/i);
    expect(guestErrorText(new CabinetError(503, "CAB_CLOSED", "x"))).not.toMatch(/guest/i);
  });

  it("reads the app id from a Marcade widget id", () => {
    expect(appIdOfWidget("marcade-de.minagawa.fingertips-my3jim12")).toBe("de.minagawa.fingertips");
    expect(appIdOfWidget("marcade-sorting-socks-abc")).toBe("sorting-socks");
    expect(appIdOfWidget("m1-widget")).toBeNull();
  });

  it("adds and reads the inviter", () => {
    const u = withInviter("https://next.marcade.app/r/%21abc/marcade-x-1", "Yan 🦦");
    expect(u).toBe("https://next.marcade.app/r/%21abc/marcade-x-1?by=Yan+%F0%9F%A6%A6");
    expect(inviterFromLocation(new URL(u).search)).toBe("Yan 🦦");
    expect(withInviter("https://x/y", "  ")).toBe("https://x/y");
    expect(inviterFromLocation("")).toBeNull();
  });
});
