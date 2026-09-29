import { describe, expect, it } from "vitest";
import { roomLinks } from "./roomLinks";

describe("roomLinks", () => {
  it("builds matrix.to and matrix: links with the id's server as via", () => {
    const l = roomLinks("!abc123:blackpony.club")!;
    expect(l.via).toBe("blackpony.club");
    expect(l.matrixTo).toBe("https://matrix.to/#/!abc123:blackpony.club?via=blackpony.club");
    expect(l.matrixUri).toBe("matrix:roomid/abc123:blackpony.club?via=blackpony.club");
  });
  it("rejects things that aren't room ids", () => {
    expect(roomLinks("#alias:x")).toBeNull();
    expect(roomLinks("garbage")).toBeNull();
  });
});
