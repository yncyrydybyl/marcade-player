/**
 * Single-active-tab guard (part of persistent login).
 *
 * MAS refresh tokens are single-use and rotated on every refresh. Two tabs
 * running two SDK clients against the same localStorage session would refresh
 * independently and race each other's rotations: whichever persists last wins,
 * and the loser's next refresh (or the next reload) hits MAS's reuse detection
 * and kills the session. There is no ecosystem-level web refresh lock (the
 * rust-sdk's cross-process lock is untested on web); Element Web solves this by
 * enforcing a single active tab (its SessionLock) — we do the same, with the
 * Web Locks API instead of hand-rolled localStorage leases.
 *
 * Model: the active tab holds an exclusive lock for its whole page lifetime
 * (released automatically when the tab closes/crashes — no staleness
 * heuristics needed). A second tab sees the lock taken and shows a takeover
 * screen; "use here" steals the lock, which rejects the previous holder's
 * request — that tab reloads, fails to reacquire, and lands on the takeover
 * screen itself. Page-lifetime also makes the guard React-StrictMode-safe:
 * the lock is a module singleton, so a remounted effect reuses it instead of
 * deadlocking against its own held lock.
 */

export type TabLockResult =
  | { state: "acquired" }
  | { state: "blocked" }
  /** Web Locks unavailable (non-secure context / very old browser): proceed unguarded. */
  | { state: "unsupported" };

const LOCK_NAME = "marcade.active-tab.v1";

/** The page-lifetime lock attempt (singleton — see module docs). */
let pageLock: Promise<TabLockResult> | null = null;

function requestLock(
  options: { ifAvailable?: boolean; steal?: boolean },
  onLost: () => void,
): Promise<TabLockResult> {
  // globalThis-based so a non-browser context (unit tests) reads undefined
  // instead of throwing ReferenceError.
  const locks = (globalThis as { navigator?: { locks?: LockManager } }).navigator?.locks;
  if (!locks?.request) return Promise.resolve({ state: "unsupported" });
  return new Promise((resolve) => {
    locks
      .request(LOCK_NAME, options, (lock) => {
        if (lock === null) {
          // ifAvailable and the lock is held by another tab.
          resolve({ state: "blocked" });
          return undefined;
        }
        resolve({ state: "acquired" });
        // Hold the lock until the page dies. A steal by another tab rejects
        // THIS request promise with AbortError (caught below).
        return new Promise<void>(() => {});
      })
      .catch((e) => {
        if ((e as { name?: string })?.name === "AbortError") {
          // Another tab stole the lock while we held it.
          onLost();
        } else {
          // `locks.request` can reject WITHOUT invoking the callback (document
          // not fully active: prerender/bfcache/detached). That must neither
          // count as "lost" (an onLost → reload here would loop forever on a
          // prerendered page) nor leave the caller unresolved (eternal
          // "checking" spinner) — degrade to running unguarded instead.
          resolve({ state: "unsupported" });
        }
      });
  });
}

/**
 * Try to become the active tab. Resolves once the outcome is known; when
 * "acquired", the lock is held until the tab dies or another tab steals it —
 * `onLost` fires in the latter case (never for a normal tab close). Repeated
 * calls return the first attempt's result.
 */
export function acquireTabLock(onLost: () => void): Promise<TabLockResult> {
  if (!pageLock) pageLock = requestLock({ ifAvailable: true }, onLost);
  return pageLock;
}

/**
 * Take the lock over from another tab (steal — also plain-acquires when free).
 * The previous holder's `onLost` fires there. Afterwards this tab holds the
 * lock like a normal acquire; `onLost` fires here if it is stolen back.
 */
export function stealTabLock(onLost: () => void): Promise<TabLockResult> {
  pageLock = requestLock({ steal: true }, onLost);
  return pageLock;
}

/** TEST ONLY: forget the page-lifetime singleton between test cases. */
export function __resetTabLockForTests(): void {
  pageLock = null;
}
