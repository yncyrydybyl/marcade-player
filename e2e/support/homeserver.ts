/**
 * Test-homeserver helpers for the local ESS cluster (Synapse @ https://synapse.ess.test).
 * Plain Matrix Client-Server API calls used by the M1 E2E fixture: create an
 * encrypted room and install a widget state event.
 *
 * Everything `passwordLogin` mints is recorded here so the run can hand it back
 * (see `support/fixtures.ts`): each login is a fresh MAS compatibility session —
 * a device — and MAS caps a user at 50. Without teardown the suite bricks its own
 * test user after a few dozen runs ("hard device limit", every later login 403s,
 * which reads like an app bug), so nothing may leak a session or a room.
 *
 * The browser trusts the cluster's self-signed CA via Playwright's
 * `ignoreHTTPSErrors`; these node-side `fetch` calls trust it via
 * `NODE_EXTRA_CA_CERTS=e2e/support/ess-ca.crt`, set by the `test:e2e` npm script
 * (Node 25 no longer reads the OS trust store by default).
 */

export const HS_BASE = "https://synapse.ess.test";

/** Test user (override with MARCADE_TEST_USER; password defaults to the username). */
export const TEST_USER = process.env.MARCADE_TEST_USER ?? "marcade";
export const TEST_PASS = process.env.MARCADE_TEST_PASS ?? TEST_USER;

export interface LoginResult {
  accessToken: string;
  userId: string;
  deviceId: string;
}

/**
 * MAS-compat password login (test users created with password == username).
 *
 * Every spec logs in, so a full run knocks on /login half a dozen times within a
 * minute and Synapse's limiter answers 429 with a `retry_after_ms` that is often
 * seconds long. The old fixed 0.5-1.5 s backoff gave up well inside that window
 * and reported "login failed after retries", which looks like a broken fixture
 * rather than a throttle — so honor what the server actually asks for.
 */
export async function passwordLogin(user: string, password: string): Promise<LoginResult> {
  let lastErr = "";
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await fetch(`${HS_BASE}/_matrix/client/v3/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "m.login.password",
        identifier: { type: "m.id.user", user },
        password,
      }),
    });
    if (res.ok) {
      const j = (await res.json()) as { access_token: string; user_id: string; device_id: string };
      const out = { accessToken: j.access_token, userId: j.user_id, deviceId: j.device_id };
      // Record it BEFORE the caller can throw, so teardown reclaims the device
      // slot even when the test that asked for it never reaches its first assert.
      // Nothing here calls the API with this token — see registerTestRoom.
      MINTED.push({ ...out, rooms: new Set<string>() });
      return out;
    }
    const body = await res.text();
    lastErr = `${res.status} ${body}`;
    // A device-limit 403 is terminal — no amount of waiting frees a slot, and
    // retrying only buries the one message that says how to fix it.
    if (res.status === 403 && body.includes("device limit")) break;
    let waitMs = 500 * (attempt + 1);
    if (res.status === 429) {
      // Synapse puts the wait in the body (retry_after_ms); some proxies put it
      // in Retry-After (seconds). Take whichever is present, capped.
      const header = Number(res.headers.get("Retry-After"));
      let fromBody = 0;
      try {
        fromBody = Number((JSON.parse(body) as { retry_after_ms?: number }).retry_after_ms) || 0;
      } catch {
        /* not JSON — fall back to the header/backoff */
      }
      waitMs = Math.min(Math.max(waitMs, fromBody, header * 1000 || 0), 30_000);
    }
    await new Promise((r) => setTimeout(r, waitMs));
  }
  throw new Error(`login failed after retries → ${lastErr}`);
}

/**
 * Sessions minted during the current test, each with the rooms it is responsible
 * for. `drainTestSessions` hands them over exactly once, so a second teardown
 * pass cannot try to log the same device out twice.
 */
const MINTED: TestSession[] = [];

export interface TestSession extends LoginResult {
  /** Rooms this test created, registered as they are made (see registerTestRoom). */
  rooms: Set<string>;
}

/** Take (and forget) everything minted so far. Teardown owns what it returns. */
export function drainTestSessions(): TestSession[] {
  return MINTED.splice(0, MINTED.length);
}

/**
 * Mark a room for teardown. Rooms are registered explicitly rather than found by
 * diffing /joined_rooms: touching a freshly minted compat token from node BEFORE
 * the browser does leaves the app stuck on "Restoring your session…" (reproduced
 * against m1-widget's reload test), so the fixture never probes a live session.
 *
 * `token` picks the session that owns the room; the default is the most recent
 * login, which is the right one for a single-session test.
 */
export function registerTestRoom(roomId: string, token?: string): void {
  const owner = token
    ? MINTED.find((m) => m.accessToken === token)
    : MINTED[MINTED.length - 1];
  owner?.rooms.add(roomId);
}

/**
 * Undo one test's footprint: leave + forget the rooms it made, then end the
 * session — the logout is what actually frees the MAS device slot. Best-effort
 * by design: a failed cleanup must never fail a test that already passed, and a
 * room the app already left is not an error.
 */
export async function cleanupTestSession(s: TestSession): Promise<void> {
  for (const roomId of s.rooms) {
    const r = encodeURIComponent(roomId);
    try {
      await csApi(s.accessToken, "POST", `/v3/rooms/${r}/leave`, {});
      await csApi(s.accessToken, "POST", `/v3/rooms/${r}/forget`, {});
    } catch {
      /* best effort */
    }
  }
  try {
    await fetch(`${HS_BASE}/_matrix/client/v3/logout`, {
      method: "POST",
      headers: { Authorization: `Bearer ${s.accessToken}` },
    });
  } catch {
    /* best effort */
  }
}

async function csApi<T>(
  token: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const res = await fetch(`${HS_BASE}/_matrix/client${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

/** Create an encrypted room; returns its room id. */
export async function createEncryptedRoom(token: string, name: string): Promise<string> {
  const r = await csApi<{ room_id: string }>(token, "POST", "/v3/createRoom", {
    name,
    preset: "private_chat",
    initial_state: [
      {
        type: "m.room.encryption",
        state_key: "",
        content: { algorithm: "m.megolm.v1.aes-sha2" },
      },
    ],
  });
  registerTestRoom(r.room_id, token);
  return r.room_id;
}

/** Install a widget as a room state event (m.widget). */
export async function installWidget(
  token: string,
  roomId: string,
  widgetId: string,
  url: string,
  name: string,
): Promise<void> {
  await csApi(
    token,
    "PUT",
    `/v3/rooms/${encodeURIComponent(roomId)}/state/m.widget/${encodeURIComponent(widgetId)}`,
    { url, name, type: "m.custom", waitForIframeLoad: true },
  );
}
