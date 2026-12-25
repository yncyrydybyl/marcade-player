import { describe, expect, it } from "vitest";
import type { WidgetApp } from "../apps/catalog";
import type { RoomSummary } from "../matrix/api";
import { allApps, identityOf, matches, sharedApps } from "./apps";

const store = (id: string, name: string): WidgetApp => ({
  id,
  name,
  tagline: `${name} tagline`,
  category: "Utility",
  emoji: "🧩",
  url: `https://marcade.store/apps/${id}/latest/?theme=$org.matrix.msc2873.client_theme`,
  type: "m.custom",
});
const catalog = [store("de.minagawa.fingertips", "Fingertips"), store("net.nordeck.poll", "Poll")];
const w = (widgetId: string, rawUrl: string) => ({ widgetId, rawUrl, waitForIframeLoad: false });

const rooms: RoomSummary[] = [
  {
    id: "!a:x",
    name: "Alpha",
    widgets: [
      w("w1", "https://marcade.store/apps/de.minagawa.fingertips/0.2.0/?x=$matrix_user_id"),
      w("w2", "https://pad.example.org/p/abc"),
    ],
  },
  { id: "!b:x", name: "Beta", widgets: [w("w3", "https://marcade.store/apps/de.minagawa.fingertips/latest/")] },
];

describe("v2 apps (ADR 0016)", () => {
  it("one tile per app across rooms and versions", () => {
    const tiles = sharedApps(rooms, catalog);
    expect(tiles.map((t) => [t.key, t.places.length])).toEqual([
      ["de.minagawa.fingertips", 2],
      ["https://pad.example.org", 1],
    ]);
    expect(tiles[0]!.name).toBe("Fingertips");
    expect(tiles[0]!.inStore).toBe(true);
    expect(tiles[1]!.inStore).toBe(false);
  });

  it("identity: catalog id, else origin", () => {
    expect(identityOf("https://marcade.store/apps/net.nordeck.poll/1.0.0/", catalog)).toBe("net.nordeck.poll");
    expect(identityOf("https://pad.example.org/p/x", catalog)).toBe("https://pad.example.org");
  });

  it("All = Shared plus store apps not installed anywhere", () => {
    const all = allApps(sharedApps(rooms, catalog), catalog);
    expect(all.map((t) => t.key)).toEqual(["de.minagawa.fingertips", "https://pad.example.org", "net.nordeck.poll"]);
  });

  it("search matches name, room and ignores accents", () => {
    const [fingertips] = sharedApps(rooms, catalog);
    expect(matches(fingertips!, "FINGER")).toBe(true);
    expect(matches(fingertips!, "beta")).toBe(true);
    expect(matches({ ...fingertips!, name: "Café" }, "cafe")).toBe(true);
    expect(matches(fingertips!, "zzz")).toBe(false);
  });
});
