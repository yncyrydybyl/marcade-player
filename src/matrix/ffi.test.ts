import { describe, expect, it, vi } from "vitest";
import { withRetries } from "./ffi";

describe("withRetries (engine load)", () => {
  const noSleep = vi.fn(async () => {});

  it("retries a failed load (a dropped wasm fetch) and returns the later success", async () => {
    const load = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce("ffi");
    await expect(withRetries(load, [10, 20], noSleep)).resolves.toBe("ffi");
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("gives up after the last delay with the last error", async () => {
    const load = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    await expect(withRetries(load, [10, 20], noSleep)).rejects.toThrow("Failed to fetch");
    expect(load).toHaveBeenCalledTimes(3);
  });
});
