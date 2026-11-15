import { describe, expect, it } from "vitest";
import { BUILD, buildLabel } from "./buildInfo";

describe("buildLabel", () => {
  const b = { commit: "0123456789abcdef", branch: "main", dirty: false, builtAt: "2026-11-15T05:00:00.000Z" };
  it("is short for a clean main build", () => {
    expect(buildLabel(b)).toBe("Build 0123456 · 2026-11-15");
  });
  it("names the branch and uncommitted changes otherwise", () => {
    expect(buildLabel({ ...b, branch: "feat/runtime-capabilities" })).toBe(
      "Build 0123456 · feat/runtime-capabilities · 2026-11-15",
    );
    expect(buildLabel({ ...b, dirty: true })).toBe("Build 0123456 · main, uncommitted changes · 2026-11-15");
  });
  it("is stamped by the build", () => {
    expect(BUILD.commit).toMatch(/^[0-9a-f]{40}$|^unknown$/);
  });
});
