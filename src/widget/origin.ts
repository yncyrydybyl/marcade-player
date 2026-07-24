/**
 * Iframe origin validation for the postMessage bridge (ADR 0006 strict mode).
 *
 * aurora sends outbound messages to "*" (any origin) while only checking inbound
 * origins — a classic widget leak. In strict mode we target and accept exactly
 * the widget's own origin. Clean-room (ADR 0009).
 */

/** The origin of a resolved widget URL, or null if it cannot be parsed. */
export function widgetOrigin(widgetUrl: string): string | null {
  try {
    return new URL(widgetUrl).origin;
  } catch {
    return null;
  }
}

/**
 * Is an inbound MessageEvent from the expected widget origin?
 * In strict mode a mismatch is dropped. In probe mode the caller may accept and
 * log instead (to study cross-origin leakage).
 */
export function isTrustedOrigin(
  eventOrigin: string,
  expected: string | null,
): boolean {
  return expected !== null && eventOrigin === expected;
}
