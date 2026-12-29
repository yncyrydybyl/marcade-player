import { afterEach, describe, expect, it, vi } from "vitest";
import { playerDisplayName } from "./AccountChip";

describe("playerDisplayName", () => {
  afterEach(() => vi.unstubAllGlobals());
  const store = (v: unknown) =>
    vi.stubGlobal("localStorage", { getItem: (k: string) => (k === "marcade.guest.v1" ? JSON.stringify(v) : null) });

  it("prefers the profile's display name over the name stored at Play", () => {
    store({ userId: "@guest_x:marcade.app", name: "mira 🦄" });
    expect(playerDisplayName("@guest_x:marcade.app", "mira")).toBe("mira");
  });

  it("falls back to the stored name, then to You", () => {
    store({ userId: "@guest_x:marcade.app", name: "mira 🦄" });
    expect(playerDisplayName("@guest_x:marcade.app", null)).toBe("mira 🦄");
    expect(playerDisplayName("@guest_x:marcade.app", "  ")).toBe("mira 🦄");
    expect(playerDisplayName("@someone:else")).toBe("You");
  });
});
