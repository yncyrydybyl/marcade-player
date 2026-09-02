/**
 * Unit tests for the single-active-tab guard, against a scripted fake of the
 * Web Locks API (node test environment has no real one).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetTabLockForTests, acquireTabLock, stealTabLock } from "./tabLock";

type Callback = (lock: { name: string } | null) => unknown;

/**
 * Minimal exclusive-lock manager: grants when free; `ifAvailable` yields null
 * when held; `steal` aborts the current holder's request promise (AbortError)
 * and grants immediately — the semantics tabLock.ts relies on.
 */
function fakeLocks() {
  let holder: { reject: (e: Error) => void } | null = null;
  return {
    held: () => holder !== null,
    request(name: string, options: any, cb: Callback): Promise<unknown> {
      return new Promise((resolve, reject) => {
        if (holder && options?.steal) {
          holder.reject(Object.assign(new Error("stolen"), { name: "AbortError" }));
          holder = null;
        }
        if (holder) {
          if (options?.ifAvailable) {
            resolve(cb(null));
            return;
          }
          reject(new Error("would block — not modeled"));
          return;
        }
        holder = { reject };
        const released = cb({ name });
        // The request promise settles when the callback's promise does (i.e.
        // never, for a held page-lifetime lock) — or via steal-reject above.
        Promise.resolve(released).then(resolve, reject);
      });
    },
  };
}

describe("tab lock", () => {
  let locks: ReturnType<typeof fakeLocks>;
  beforeEach(() => {
    __resetTabLockForTests();
    locks = fakeLocks();
    vi.stubGlobal("navigator", { locks });
  });
  afterEach(() => {
    __resetTabLockForTests();
    vi.unstubAllGlobals();
  });

  it("acquires when free and holds the lock", async () => {
    const r = await acquireTabLock(() => {});
    expect(r.state).toBe("acquired");
    expect(locks.held()).toBe(true);
  });

  it("is a page-lifetime singleton (StrictMode-safe re-entry)", async () => {
    const r1 = await acquireTabLock(() => {});
    const r2 = await acquireTabLock(() => {});
    expect(r1.state).toBe("acquired");
    // The second call reuses the first attempt instead of colliding with the
    // page's own held lock (which would misreport "blocked").
    expect(r2.state).toBe("acquired");
  });

  it("reports blocked when another tab holds the lock", async () => {
    await acquireTabLock(() => {}); // "other tab"
    __resetTabLockForTests(); // simulate a second page against the same manager
    const r = await acquireTabLock(() => {});
    expect(r.state).toBe("blocked");
  });

  it("steal takes the lock over and fires the previous holder's onLost", async () => {
    let lost = false;
    await acquireTabLock(() => {
      lost = true;
    });
    __resetTabLockForTests(); // second page
    const r = await stealTabLock(() => {});
    expect(r.state).toBe("acquired");
    // The previous holder's request promise was aborted → its onLost ran.
    await new Promise((res) => setTimeout(res, 0));
    expect(lost).toBe(true);
    expect(locks.held()).toBe(true);
  });

  it("steal also acquires when the lock is free", async () => {
    const r = await stealTabLock(() => {});
    expect(r.state).toBe("acquired");
  });

  it("degrades to unsupported on a non-Abort rejection (no onLost, no hang)", async () => {
    // Per spec locks.request can reject WITHOUT running the callback (document
    // not fully active: prerender/bfcache). That must not fire onLost — an
    // onLost→reload there would loop forever — and must still resolve.
    let lost = false;
    vi.stubGlobal("navigator", {
      locks: { request: () => Promise.reject(new Error("document not fully active")) },
    });
    const r = await acquireTabLock(() => {
      lost = true;
    });
    expect(r.state).toBe("unsupported");
    await new Promise((res) => setTimeout(res, 0));
    expect(lost).toBe(false);
  });

  it("reports unsupported without Web Locks and never throws", async () => {
    vi.stubGlobal("navigator", {});
    const r = await acquireTabLock(() => {});
    expect(r.state).toBe("unsupported");
  });
});
