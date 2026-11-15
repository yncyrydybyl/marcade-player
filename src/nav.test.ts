import { describe, expect, it } from "vitest";
import { isNavEntry, navAction, navEntry, navUrl, tabFromSearch } from "./nav";

describe("nav", () => {
  it("reads the section from ?tab=, Rooms otherwise", () => {
    expect(tabFromSearch("?tab=apps")).toBe("apps");
    expect(tabFromSearch("?tab=wishes")).toBe("wishes");
    expect(tabFromSearch("")).toBe("rooms");
    expect(tabFromSearch("?tab=evil")).toBe("rooms");
  });

  it("mirrors the view in the URL", () => {
    expect(navUrl("/", "rooms")).toBe("/");
    expect(navUrl("/", "apps")).toBe("/?tab=apps");
    expect(navUrl("/", "apps", { rawUrl: "https://w.example/?a=1", roomId: "!r:x" })).toBe(
      "/?widget=https%3A%2F%2Fw.example%2F%3Fa%3D1&room=%21r%3Ax",
    );
  });

  it("replaces the first entry and unchanged views, pushes real changes", () => {
    expect(navAction(null, navEntry("rooms", null))).toBe("replace");
    expect(navAction({ foreign: true }, navEntry("rooms", null))).toBe("replace");
    expect(navAction(navEntry("rooms", null), navEntry("rooms", null))).toBe("replace");
    expect(navAction(navEntry("rooms", null), navEntry("apps", null))).toBe("push");
    expect(navAction(navEntry("rooms", null), navEntry("rooms", "!r::w"))).toBe("push");
    expect(navAction(navEntry("rooms", "!r::w"), navEntry("rooms", null))).toBe("push");
    expect(navAction(navEntry("rooms", "!r::a"), navEntry("rooms", "!r::b"))).toBe("push");
  });

  it("does not add an entry when only the section behind a widget changes", () => {
    expect(navAction(navEntry("apps", "!r::w"), navEntry("rooms", "!r::w"))).toBe("replace");
  });

  it("trusts only entries it wrote", () => {
    expect(isNavEntry(navEntry("apps", "k"))).toBe(true);
    expect(isNavEntry({ marcade: 1, tab: "admin", widget: null })).toBe(false);
    expect(isNavEntry({ marcade: 1, tab: "apps", widget: 3 })).toBe(false);
    expect(isNavEntry(undefined)).toBe(false);
  });
});
