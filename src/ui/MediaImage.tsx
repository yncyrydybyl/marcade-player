/**
 * Homeserver media that needs a bearer token (Matrix v1.11 authenticated
 * media, MSC3916): a bare <img src> gets a 401/404 on current Synapse, so
 * thumbnails are fetched with the session token and rendered as blob: URLs.
 *
 * `useAuthedMedia(url, getToken)` returns `null` while loading, the blob URL on
 * success, or `"error"`. Results are cached per URL for the page's lifetime
 * (a room list re-renders often; the same 64px thumbnail must not be fetched
 * twice), including failures, so a 404 avatar doesn't retry on every render.
 */
import { useEffect, useState } from "react";

type Entry = Promise<string | "error">;
const CACHE = new Map<string, Entry>();

async function fetchBlobUrl(url: string, getToken: () => Promise<string>): Promise<string | "error"> {
  try {
    const token = await getToken();
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) return "error";
    const blob = await res.blob();
    if (!/^image\//.test(blob.type)) return "error";
    return URL.createObjectURL(blob);
  } catch {
    return "error";
  }
}

export function useAuthedMedia(
  url: string | null,
  getToken: (() => Promise<string>) | undefined,
): string | "error" | null {
  const [state, setState] = useState<string | "error" | null>(null);
  useEffect(() => {
    if (!url || !getToken) {
      setState("error");
      return;
    }
    let live = true;
    let p = CACHE.get(url);
    if (!p) {
      p = fetchBlobUrl(url, getToken);
      CACHE.set(url, p);
    }
    setState(null);
    void p.then((v) => {
      if (live) setState(v);
    });
    return () => {
      live = false;
    };
  }, [url, getToken]);
  return state;
}

/** Test/reset hook: forget cached media (used by unit tests and sign-out). */
export function clearMediaCache(): void {
  CACHE.clear();
}
