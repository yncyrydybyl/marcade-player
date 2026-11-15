/**
 * Type-ahead list for the sign-in homeserver field (#10, pure, unit-tested).
 *
 * A bundled snapshot, never fetched at runtime. Until marcade-matrix-domains
 * ships its ranked `domains.json`, this is that project's `data/seed.json`
 * (2026-09-26), whose order is its fallback ranking: largest first, by a
 * popularity proxy (nobody publishes per-server user counts).
 */
export const HOMESERVER_DOMAINS: readonly string[] = [
  "matrix.org", "mozilla.org", "tchncs.de", "envs.net", "kde.org", "fedora.im", "gnome.org",
  "element.io", "beeper.com", "unredacted.org", "catgirl.cloud", "nope.chat", "xmr.se",
  "t2bot.io", "tu-dresden.de", "nitro.chat", "converser.eu", "one.ems.host", "opensuse.org",
  "private.coffee", "pub.solar", "synod.im", "gitter.im",
  "datanauten.de", "blackpony.club",
];

/**
 * Domains matching what was typed: prefix matches first, then substring
 * matches, each in ranking order. Nothing for an empty field, a full URL, or
 * an exact match (there is nothing left to complete).
 */
export function suggestHomeservers(query: string, domains = HOMESERVER_DOMAINS, max = 6): string[] {
  const q = query.trim().toLowerCase();
  if (!q || q.includes("/") || domains.includes(q)) return [];
  const prefix = domains.filter((d) => d.startsWith(q));
  const inner = domains.filter((d) => !d.startsWith(q) && d.includes(q));
  return [...prefix, ...inner].slice(0, max);
}
