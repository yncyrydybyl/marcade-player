import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { leadingZeroBitsOf, sha256Into, solvePowSync } from "./pow";

const hex = (h: Int32Array) => [...h].map((x) => (x >>> 0).toString(16).padStart(8, "0")).join("");

describe("pow", () => {
  it("sha256 matches node for one- and two-block messages", () => {
    for (const msg of ["", "abc", "x".repeat(55), "y".repeat(56), "z".repeat(64), "q".repeat(100)]) {
      const bytes = new TextEncoder().encode(msg);
      const buf = new Uint8Array(256);
      buf.set(bytes);
      expect(hex(sha256Into(buf, bytes.length))).toBe(createHash("sha256").update(msg).digest("hex"));
    }
  });

  it("finds a solution the provisioner accepts", () => {
    const nonce = "Qm9vdHN0cmFwcGluZy1ub25jZS1mb3ItdGVzdHMtMTIz";
    const s = solvePowSync(nonce, 12)!;
    const d = createHash("sha256").update(nonce + s).digest();
    let n = 0;
    for (const byte of d) { if (byte === 0) { n += 8; continue; } n += Math.clz32(byte) - 24; break; }
    expect(n).toBeGreaterThanOrEqual(12);
    expect(leadingZeroBitsOf(new Int32Array([0, 0x00ffffff]))).toBe(40);
  });

  it("splits the search space between workers", () => {
    expect(solvePowSync("n", 64, 1, 2, 10)).toBeNull();
  });
});
