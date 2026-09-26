/**
 * Small (16–20px) widget icon with a resilient fallback chain: it walks the
 * ordered `sources` (from widget/icon.ts — HS avatar thumbnail, then origin
 * favicon) and falls back to a generic glyph once every image errors. A broken
 * image must never break layout — the <img> is fixed-size and the terminal
 * fallback is a plain glyph span, so chips/tabs keep their footprint whether
 * media auth (MSC3916) rejects us, the favicon 404s, or there is no source at
 * all.
 */
import { useEffect, useState } from "react";

export function WidgetIcon(props: { sources: string[]; size?: number }) {
  const { sources, size = 16 } = props;
  const [failed, setFailed] = useState(0);
  // Reset the fallback walk when the source list itself changes (e.g. a row is
  // recycled for a different widget) — otherwise a stale failure count could
  // skip a perfectly good icon.
  const key = sources.join("\n");
  useEffect(() => setFailed(0), [key]);

  if (failed >= sources.length) {
    return (
      <span className="mc-wicon mc-wicon-glyph" style={{ fontSize: size }} aria-hidden="true">
        🧩
      </span>
    );
  }
  return (
    <img
      className="mc-wicon"
      src={sources[failed]}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed((n) => n + 1)}
    />
  );
}
