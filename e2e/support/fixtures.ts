/**
 * The `test` every spec that signs in must import, in place of `@playwright/test`.
 *
 * Each `passwordLogin` opens a MAS compatibility session — a device — and MAS
 * caps the test user at 50 of them. A suite that only ever creates them works
 * fine for a while and then bricks its own fixture: logins start failing with
 * "hard device limit", and every spec fails at its first line for a reason that
 * has nothing to do with the app. The auto fixture below closes that loop, so a
 * device (and any room the test registered) dies with the test that made it.
 *
 * Test-scoped, not worker-scoped. A worker-scoped drain looks tidier — one burst
 * at the end instead of a logout between tests — but Playwright discards a worker
 * after a failure, and the sessions of the tests that failed were exactly the ones
 * left behind (measured: 3 leaked over one red run). Per-test teardown runs even
 * when the test body fails, which is when leaking matters most.
 *
 * Teardown is best-effort and never fails a test: a green run must not turn red
 * because the homeserver was slow to accept a logout.
 */
import { test as base } from "@playwright/test";
import { cleanupTestSession, drainTestSessions } from "./homeserver";

export const test = base.extend<{ sessionCleanup: void }>({
  sessionCleanup: [
    async ({}, use) => {
      await use();
      for (const s of drainTestSessions()) await cleanupTestSession(s);
    },
    // auto: every spec gets the teardown without asking — the one that forgets
    // is exactly the one that would leak.
    { auto: true },
  ],
});

export { expect } from "@playwright/test";
