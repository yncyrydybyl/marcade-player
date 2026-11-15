import { describe, expect, it } from "vitest";
import { HOMESERVER_DOMAINS, suggestHomeservers } from "./homeservers";

describe("suggestHomeservers", () => {
  it("offers tchncs.de first for 'tch'", () => {
    expect(suggestHomeservers("tch")[0]).toBe("tchncs.de");
  });

  it("puts prefix matches before substring matches, in ranking order", () => {
    // "org": no prefix match; substring matches keep the list's order.
    expect(suggestHomeservers("org").slice(0, 3)).toEqual(["matrix.org", "mozilla.org", "kde.org"]);
    expect(suggestHomeservers("ma")).toEqual(["matrix.org"]);
  });

  it("is case- and whitespace-insensitive and capped", () => {
    expect(suggestHomeservers("  KDE ")).toEqual(["kde.org"]);
    expect(suggestHomeservers("e", HOMESERVER_DOMAINS, 4)).toHaveLength(4);
  });

  it("offers nothing to complete for empty input, URLs or an exact match", () => {
    expect(suggestHomeservers("")).toEqual([]);
    expect(suggestHomeservers("https://synapse.ess.test")).toEqual([]);
    expect(suggestHomeservers("matrix.org")).toEqual([]);
    expect(suggestHomeservers("zzz-nothing")).toEqual([]);
  });
});
