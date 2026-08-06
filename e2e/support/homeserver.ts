/**
 * Test-homeserver helpers for the local ESS cluster (Synapse @ https://synapse.ess.test).
 * Plain Matrix Client-Server API calls used by the M1 E2E fixture: create an
 * encrypted room and install a widget state event. The browser trusts the
 * cluster's self-signed CA via Playwright's `ignoreHTTPSErrors`; these node-side
 * `fetch` calls trust it via `NODE_EXTRA_CA_CERTS=e2e/support/ess-ca.crt`, set by
 * the `test:e2e` npm script (Node 25 no longer reads the OS trust store by
 * default).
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

/** MAS-compat password login (test users created with password == username). */
export async function passwordLogin(user: string, password: string): Promise<LoginResult> {
  let lastErr = "";
  // Retry: parallel test workers logging in at once can hit transient rate limits.
  for (let attempt = 0; attempt < 4; attempt++) {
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
      return { accessToken: j.access_token, userId: j.user_id, deviceId: j.device_id };
    }
    lastErr = `${res.status} ${await res.text()}`;
    await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
  }
  throw new Error(`login failed after retries → ${lastErr}`);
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
