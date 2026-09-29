/**
 * Widget icon with a resilient fallback chain, at any size (16px chips in the
 * tab strip, 40px tiles in the room list):
 *
 *  1. the widget's `avatar_url` (mxc://) via the AUTHENTICATED thumbnail
 *     endpoint, fetched with the session token (`getToken`) — the only source
 *     that works on current Synapse;
 *  2. the legacy unauthenticated thumbnail and the origin favicon as plain
 *     <img> (`sources`, from widget/icon.ts) — kept for servers/hosts where
 *     they still work;
 *  3. an emoji (`emoji`, e.g. the matching catalog app's) in a tinted tile;
 *  4. a generic glyph.
 *
 * A broken image must never break layout: every branch has the same fixed
 * footprint.
 */
import { useEffect, useState } from "react";
import { useAuthedMedia } from "./MediaImage";

export interface WidgetIconProps {
  /** Ordered unauthenticated sources (legacy thumbnail, favicon). */
  sources: string[];
  /** Authenticated thumbnail URL (mxcToAuthedThumbnailUrl) — tried first. */
  authedSrc?: string | null;
  getToken?: () => Promise<string>;
  /** Meaningful fallback (catalog emoji) before the generic glyph. */
  emoji?: string;
  /**
   * Name used for a monogram tile when there is neither an image nor a
   * specific emoji — 30 identical puzzle pieces tell the user nothing, a
   * lettered, colour-hashed tile at least distinguishes widgets.
   */
  label?: string;
  size?: number;
}

/** Stable hue from a string, for monogram tiles. */
export function hueOf(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h % 360;
}

/** Emoji that carry no information (catalog default / placeholders). */
const GENERIC_EMOJI = new Set(["🧩", "❓", ""]);

export function WidgetIcon(props: WidgetIconProps) {
  const { sources, authedSrc = null, getToken, emoji, label, size = 16 } = props;
  const authed = useAuthedMedia(authedSrc, getToken);
  const [failed, setFailed] = useState(0);
  // Reset the fallback walk when the source list itself changes (a row is
  // recycled for a different widget) — a stale failure count would skip a
  // perfectly good icon.
  const key = sources.join("\n");
  useEffect(() => setFailed(0), [key]);

  const style = { width: size, height: size };
  if (authed === null && authedSrc && getToken) {
    // Loading the authenticated thumbnail: hold the footprint, no flash.
    return <span className="mc-wicon mc-wicon-glyph" style={style} aria-hidden="true" />;
  }
  if (typeof authed === "string" && authed !== "error") {
    return <img className="mc-wicon" src={authed} style={style} alt="" aria-hidden="true" />;
  }
  if (failed < sources.length) {
    return (
      <img
        className="mc-wicon"
        src={sources[failed]}
        style={style}
        alt=""
        aria-hidden="true"
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed((n) => n + 1)}
      />
    );
  }
  if (emoji && !GENERIC_EMOJI.has(emoji)) {
    return (
      <span className="mc-wicon mc-wicon-glyph" style={{ ...style, fontSize: Math.round(size * 0.6) }} aria-hidden="true">
        {emoji}
      </span>
    );
  }
  const letter = (label ?? "").trim().replace(/^[#!@]/, "")[0];
  if (letter) {
    return (
      <span
        className="mc-wicon mc-wicon-mono"
        style={{ ...style, fontSize: Math.round(size * 0.48), background: `hsl(${hueOf(label!)} 55% 45%)` }}
        aria-hidden="true"
      >
        {letter.toUpperCase()}
      </span>
    );
  }
  return (
    <span className="mc-wicon mc-wicon-glyph" style={{ ...style, fontSize: Math.round(size * 0.6) }} aria-hidden="true">
      🧩
    </span>
  );
}
