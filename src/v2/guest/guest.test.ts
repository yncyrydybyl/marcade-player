import { describe, expect, it } from "vitest";
import { b64url, CabinetError, guestErrorText, rollName } from "./guest";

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
});
