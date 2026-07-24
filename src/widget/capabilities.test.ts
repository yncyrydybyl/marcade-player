import { describe, expect, it } from "vitest";
import { negotiateCapabilities } from "./capabilities";
import { isTrustedOrigin, widgetOrigin } from "./origin";

describe("negotiateCapabilities", () => {
  const requested = ["m.send.event:m.room.message", "m.read.state", "m.always_on_screen"];

  it("strict mode grants only the user-approved subset", async () => {
    const consent = async () => ["m.read.state"];
    const d = await negotiateCapabilities(requested, "strict", consent);
    expect(d.approved).toEqual(["m.read.state"]);
    expect(d.denied).toEqual(["m.send.event:m.room.message", "m.always_on_screen"]);
  });

  it("probe mode grants everything and denies nothing", async () => {
    const consent = async () => {
      throw new Error("consent must not be called in probe mode");
    };
    const d = await negotiateCapabilities(requested, "probe", consent);
    expect(d.approved).toEqual(requested);
    expect(d.denied).toEqual([]);
  });
});

describe("origin validation", () => {
  it("extracts a widget origin", () => {
    expect(widgetOrigin("https://widget.example/#/?a=1")).toBe("https://widget.example");
    expect(widgetOrigin("not a url")).toBeNull();
  });

  it("accepts only the exact expected origin", () => {
    expect(isTrustedOrigin("https://widget.example", "https://widget.example")).toBe(true);
    expect(isTrustedOrigin("https://evil.example", "https://widget.example")).toBe(false);
    expect(isTrustedOrigin("https://widget.example", null)).toBe(false);
  });
});
