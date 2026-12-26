/**
 * Error reports to the Marcade rageshake server (ADR 0036). Fire-and-forget,
 * never throws, nothing personal: callers pass no Matrix ids, room ids or tokens.
 */
import { BUILD } from "./buildInfo";

export const RAGESHAKE_URL = "https://marcade.app/_rageshake/api/submit";

const sent = new Set<string>();

/** Strip what must not leave the device: Matrix ids, room ids, tokens in URLs. */
export function scrub(text: string): string {
  return text
    .replace(/![A-Za-z0-9_\-+/=.]+(:[A-Za-z0-9.\-]+)?/g, "!<room>")
    .replace(/@[A-Za-z0-9._=\-/+]+:[A-Za-z0-9.\-]+/g, "@<user>")
    .replace(/([?&#](access_token|token|loginToken)=)[^&\s]+/gi, "$1<redacted>");
}

/** Send one report per label + message per page load. */
export function sendReport(label: string, message: string, fields: Record<string, string> = {}): void {
  try {
    const text = scrub(message);
    const key = `${label}\n${text}`;
    if (sent.has(key)) return;
    sent.add(key);
    const f = new FormData();
    f.append("app", "marcade");
    f.append("version", BUILD.commit);
    f.append("label", label);
    f.append("user_agent", navigator.userAgent);
    f.append("text", text);
    for (const [k, v] of Object.entries(fields)) f.append(k, scrub(v));
    void fetch(RAGESHAKE_URL, { method: "POST", body: f }).catch(() => {});
  } catch {
    /* reporting must never break the app */
  }
}
