/**
 * Widget-URL admission check (security chokepoint).
 *
 * Widget URLs land in an iframe `src` whose sandbox includes `allow-same-origin`
 * + `allow-scripts`. Two hard rules follow:
 *  - only https (or localhost http for dev) — never `javascript:`, `data:`,
 *    `blob:` or anything else executable-in-context;
 *  - never the app's own origin — a same-origin document would share our
 *    localStorage, including the persisted session tokens.
 */
export function widgetUrlProblem(raw: string, appOrigin?: string): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return "That doesn’t look like a valid URL.";
  }
  const isLocalhostDev =
    u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
  if (u.protocol !== "https:" && !isLocalhostDev) {
    return "Widget URLs must use https://";
  }
  const own = appOrigin ?? (typeof window !== "undefined" ? window.location.origin : undefined);
  if (own && u.origin === own) {
    return "Widgets can’t be served from Marcade’s own origin.";
  }
  return null;
}
