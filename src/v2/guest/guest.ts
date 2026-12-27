/**
 * Guest accounts (ADR 0035) through the cabinet provisioner (marcade-cabinet,
 * docs/specs/provisioning.md § 12): challenge → proof of work → provision with a
 * WebCrypto install key → access token for `@guest_<id>:marcade.app`.
 *
 * The install key is a non-extractable P-256 key kept in IndexedDB; it signs the
 * provision body and later requests (keep the account). The recovery secret stays in
 * localStorage; only its sha256 goes to the provisioner.
 */
import { solvePowSync } from "./pow";

export const CABINET_URL: string =
  (import.meta.env.VITE_MARCADE_CABINET as string | undefined)?.replace(/\/$/, "") ??
  "https://marcade.app/_cabinet";
export const GUEST_SERVER = "marcade.app";
const GAME = "marcade";
const GUEST_KEY = "marcade.guest.v1";
const DB = "marcade-guest";

export interface GuestInfo {
  userId: string;
  recoverySecret: string;
  kept?: boolean;
  /** The name picked at "Play" (ADR 0035 amd. 2: shown in the name chip and the save sheet). */
  name?: string;
}

export class CabinetError extends Error {
  constructor(
    readonly status: number,
    readonly errcode: string,
    message: string,
    readonly retryAfterMs?: number,
  ) {
    super(message);
  }
}

// ---- small encoders ----------------------------------------------------------------------

export const b64url = (bytes: ArrayBuffer | Uint8Array): string => {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (const b of u) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const fromB64url = (s: string): Uint8Array =>
  Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const sha256 = async (data: Uint8Array | string): Promise<Uint8Array> =>
  new Uint8Array(
    await crypto.subtle.digest(
      "SHA-256",
      (typeof data === "string" ? new TextEncoder().encode(data) : data) as Uint8Array<ArrayBuffer>,
    ),
  );
const hex = (u: Uint8Array) => [...u].map((b) => b.toString(16).padStart(2, "0")).join("");

// ---- install key (IndexedDB) --------------------------------------------------------------

function idb<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore("keys");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction("keys", mode);
      const req = run(tx.objectStore("keys"));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => open.result.close();
    };
  });
}

export interface InstallKey {
  pair: CryptoKeyPair;
  pubkey: string; // SPKI, base64url
  installId: string;
}

async function installKey(create: boolean): Promise<InstallKey | null> {
  let pair = (await idb("readonly", (s) => s.get("install")).catch(() => undefined)) as CryptoKeyPair | undefined;
  if (!pair) {
    if (!create) return null;
    pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
    await idb("readwrite", (s) => s.put(pair, "install"));
  }
  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey));
  return { pair, pubkey: b64url(spki), installId: b64url(await sha256(spki)).slice(0, 22) };
}

const sign = async (k: InstallKey, data: string): Promise<string> =>
  b64url(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, k.pair.privateKey, new TextEncoder().encode(data)));

// ---- HTTP --------------------------------------------------------------------------------

async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<any> {
  const raw = body === undefined ? "" : JSON.stringify(body);
  const res = await fetch(CABINET_URL + path, {
    method,
    headers: { ...(raw ? { "content-type": "application/json" } : {}), ...headers },
    body: raw || undefined,
  });
  const j = res.status === 204 ? {} : await res.json().catch(() => ({}));
  if (!res.ok) throw new CabinetError(res.status, j.errcode ?? "CAB_HTTP", j.error ?? `HTTP ${res.status}`, j.retry_after_ms);
  return j;
}

async function signedCall(k: InstallKey, method: string, path: string, body: unknown): Promise<any> {
  const raw = JSON.stringify(body);
  const ts = Date.now();
  const signing = `cabinet-v1\n${method}\n${path}\n${ts}\n${hex(await sha256(raw))}`;
  return call(method, path, body, {
    "x-cabinet-install": k.installId,
    "x-cabinet-timestamp": String(ts),
    "x-cabinet-signature": await sign(k, signing),
  });
}

// ---- proof of work -----------------------------------------------------------------------

/** Solve in parallel workers; falls back to the main thread where workers are unavailable. */
export async function solvePow(nonce: string, bits: number): Promise<string> {
  const n = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));
  let workers: Worker[] = [];
  try {
    workers = Array.from({ length: n }, () => new Worker(new URL("./pow.worker.ts", import.meta.url), { type: "module" }));
  } catch {
    return solvePowSync(nonce, bits)!;
  }
  try {
    return await new Promise<string>((resolve, reject) => {
      workers.forEach((w, i) => {
        w.onmessage = (e: MessageEvent<{ solution: string | null }>) => e.data.solution && resolve(e.data.solution);
        w.onerror = (e) => reject(new Error(e.message || "proof of work failed"));
        w.postMessage({ nonce, bits, start: i, step: n });
      });
    });
  } finally {
    workers.forEach((w) => w.terminate());
  }
}

// ---- guest marker ------------------------------------------------------------------------

export function guestInfo(): GuestInfo | null {
  try {
    const raw = localStorage.getItem(GUEST_KEY);
    return raw ? (JSON.parse(raw) as GuestInfo) : null;
  } catch {
    return null;
  }
}
const saveGuestInfo = (g: GuestInfo | null) => {
  try {
    if (g) localStorage.setItem(GUEST_KEY, JSON.stringify(g));
    else localStorage.removeItem(GUEST_KEY);
  } catch {
    /* storage off: the keep banner just won't show */
  }
};
/** Forget the guest marker (sign-out of a non-guest session, or after keeping). */
export const forgetGuest = () => saveGuestInfo(null);

// ---- the flows ---------------------------------------------------------------------------

export interface GuestSession {
  homeserverUrl: string;
  userId: string;
  deviceId: string;
  accessToken: string;
}

export type GuestPhase = "key" | "puzzle" | "account";

/** Make (or, for the same browser, re-issue) a guest account. */
export async function provisionGuest(displayName: string, onPhase?: (p: GuestPhase) => void): Promise<GuestSession> {
  onPhase?.("key");
  const k = (await installKey(true))!;
  const ch = await call("POST", "/v1/challenge", { game: GAME, install_pubkey: k.pubkey });
  onPhase?.("puzzle");
  const solution = await solvePow(ch.nonce, ch.pow.bits);
  onPhase?.("account");
  const previous = guestInfo();
  const recoverySecret = previous?.recoverySecret ?? b64url(crypto.getRandomValues(new Uint8Array(32)));
  const r = await call("POST", "/v1/provision", {
    game: GAME,
    display_name: displayName,
    install_pubkey: k.pubkey,
    nonce: ch.nonce,
    pow_solution: solution,
    signature: await sign(k, `cabinet-provision-v1\n${ch.nonce}\n${GAME}`),
    recovery_secret_hash: hex(await sha256(fromB64url(recoverySecret))),
  });
  if (r.credential?.type !== "access_token") throw new CabinetError(500, "CAB_CREDENTIAL", "unexpected credential");
  saveGuestInfo({ userId: r.user_id, recoverySecret, name: displayName });
  return { homeserverUrl: r.homeserver, userId: r.user_id, deviceId: r.device_id, accessToken: r.credential.access_token };
}

/** Keep the guest account: set a password. Afterwards it is a normal account (ADR 0035 § 4). */
export async function keepGuestAccount(password: string): Promise<void> {
  const k = await installKey(false);
  if (!k) throw new CabinetError(400, "CAB_NO_KEY", "this browser no longer holds the guest key");
  await signedCall(k, "POST", "/v1/upgrade/password", { password });
  const g = guestInfo();
  if (g) saveGuestInfo({ ...g, kept: true });
}

/** A room on marcade.app that guests may join, created by the Cabinet bot for the signed-in user. */
export async function createGuestRoom(
  o: { homeserverUrl: string; userId: string; accessToken: string },
  name: string,
): Promise<string> {
  const r = await fetch(
    `${o.homeserverUrl.replace(/\/$/, "")}/_matrix/client/v3/user/${encodeURIComponent(o.userId)}/openid/request_token`,
    { method: "POST", headers: { authorization: `Bearer ${o.accessToken}`, "content-type": "application/json" }, body: "{}" },
  );
  if (!r.ok) throw new Error(`Your server would not confirm who you are (HTTP ${r.status}).`);
  const openid = (await r.json()) as { access_token: string; matrix_server_name: string };
  const res = await call("POST", "/v1/guest-rooms", { openid, name });
  return res.room_id as string;
}

// ---- names -------------------------------------------------------------------------------

const ADJECTIVES = [
  "Wobbly", "Sparkly", "Sleepy", "Bouncy", "Brave", "Curious", "Fluffy", "Giggly", "Jolly", "Mighty",
  "Nimble", "Quirky", "Sneaky", "Sunny", "Swift", "Cosmic", "Dizzy", "Fancy", "Lucky", "Zippy",
];
const ANIMALS: [string, string][] = [
  ["Otter", "🦦"], ["Panda", "🐼"], ["Fox", "🦊"], ["Owl", "🦉"], ["Penguin", "🐧"], ["Hedgehog", "🦔"],
  ["Octopus", "🐙"], ["Sloth", "🦥"], ["Flamingo", "🦩"], ["Koala", "🐨"], ["Turtle", "🐢"], ["Raccoon", "🦝"],
  ["Unicorn", "🦄"], ["Frog", "🐸"], ["Bee", "🐝"], ["Dolphin", "🐬"], ["Llama", "🦙"], ["Squirrel", "🐿️"],
];

export function rollName(rand: () => number = Math.random): { name: string; emoji: string } {
  const a = ADJECTIVES[Math.floor(rand() * ADJECTIVES.length)]!;
  const [animal, emoji] = ANIMALS[Math.floor(rand() * ANIMALS.length)]!;
  return { name: `${a} ${animal}`, emoji };
}

/** User-facing text for provisioner errors. */
export function guestErrorText(e: unknown): string {
  if (e instanceof CabinetError) {
    if (e.errcode === "CAB_LIMITED") {
      const min = Math.ceil((e.retryAfterMs ?? 3_600_000) / 60_000);
      return `Lots of new players from your network right now. Try again in about ${min} minute${min === 1 ? "" : "s"}.`;
    }
    if (e.errcode === "CAB_CLOSED") return "Playing without an account is paused right now. Please try again later.";
    return e.message;
  }
  if (e instanceof TypeError) return "Could not reach the Marcade server. Check your connection.";
  return String((e as Error)?.message ?? e);
}

// ---- invite links (ADR 0035 amendment 2) -------------------------------------------------

/** The app id inside a widget id Marcade wrote (`marcade-<appId>-<base36 time>`), else null. */
export function appIdOfWidget(widgetId: string): string | null {
  const m = /^marcade-(.+)-[0-9a-z]+$/.exec(widgetId);
  return m ? m[1]! : null;
}

/** `url` with the inviter's display name as `?by=` (a greeting only, shown as given). */
export function withInviter(url: string, by: string | null | undefined): string {
  const name = (by ?? "").trim().slice(0, 60);
  if (!name) return url;
  const u = new URL(url);
  u.searchParams.set("by", name);
  return u.toString();
}

/** The inviter's name from the current link, if any. */
export function inviterFromLocation(search: string = window.location.search): string | null {
  const by = new URLSearchParams(search).get("by")?.trim();
  return by ? by.slice(0, 60) : null;
}

/** The name this browser's unsaved player picked, without the emoji. */
export function playerName(userId: string): string | null {
  const g = guestInfo();
  return g && g.userId === userId && g.name ? g.name : null;
}
