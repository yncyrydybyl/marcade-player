import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  HOMESERVER,
  HOMESERVER_PLACEHOLDER,
  clientHomeserver,
  getHomeserver,
  getSavedHomeserver,
  normalizeHomeserver,
  setHomeserver,
} from "./config";

describe("normalizeHomeserver", () => {
  it("adds https and strips paths/trailing slashes", () => {
    expect(normalizeHomeserver("matrix.example.org")).toBe("https://matrix.example.org");
    expect(normalizeHomeserver(" https://matrix.example.org/ ")).toBe("https://matrix.example.org");
    expect(normalizeHomeserver("https://matrix.example.org/_matrix/client")).toBe("https://matrix.example.org");
    expect(normalizeHomeserver("http://localhost:8008")).toBe("http://localhost:8008");
  });
  it("rejects empty or non-http input", () => {
    expect(normalizeHomeserver("")).toBe("");
    expect(normalizeHomeserver("   ")).toBe("");
    expect(normalizeHomeserver("ftp://x")).toBe("");
    expect(normalizeHomeserver("not a url")).toBe("");
  });
});

/** Minimal in-memory localStorage for the node test environment. */
function installLocalStorage(): void {
  const store = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
  };
}

describe("getHomeserver / setHomeserver", () => {
  beforeEach(installLocalStorage);
  afterEach(() => {
    delete (globalThis as any).localStorage;
  });

  it("falls back to the configured default", () => {
    expect(getHomeserver()).toBe(HOMESERVER);
  });
  it("remembers what was typed and forgets the default", () => {
    setHomeserver("  blackpony.club ");
    expect(getHomeserver()).toBe("blackpony.club");
    setHomeserver(HOMESERVER);
    expect(localStorage.getItem("marcade.homeserver.v1")).toBeNull();
    expect(getHomeserver()).toBe(HOMESERVER);
  });
  it("ignores garbage", () => {
    setHomeserver("matrix.blackpony.club");
    setHomeserver("");
    expect(getHomeserver()).toBe(HOMESERVER);
  });
  it("reports no saved choice for the default, so the field starts empty", () => {
    expect(getSavedHomeserver()).toBe("");
    setHomeserver(HOMESERVER);
    expect(getSavedHomeserver()).toBe("");
    setHomeserver("blackpony.club");
    expect(getSavedHomeserver()).toBe("blackpony.club");
  });
  it("survives unavailable storage", () => {
    delete (globalThis as any).localStorage;
    expect(getSavedHomeserver()).toBe("");
    expect(getHomeserver()).toBe(HOMESERVER);
  });
});

describe("HOMESERVER_PLACEHOLDER", () => {
  it("is the default without its scheme, i.e. what a user would type", () => {
    expect(HOMESERVER_PLACEHOLDER).not.toMatch(/^https?:|\/$/);
    expect(normalizeHomeserver(HOMESERVER_PLACEHOLDER)).toBe(normalizeHomeserver(HOMESERVER));
  });
});

describe("clientHomeserver", () => {
  it("prefers the live client's homeserver, without trailing slash", () => {
    expect(clientHomeserver({ homeserver: () => "https://matrix.blackpony.club/" }, "x")).toBe(
      "https://matrix.blackpony.club",
    );
    expect(clientHomeserver(null, "https://fallback")).toBe("https://fallback");
    expect(clientHomeserver({ homeserver: () => { throw new Error("gone"); } }, "f")).toBe("f");
  });
});
