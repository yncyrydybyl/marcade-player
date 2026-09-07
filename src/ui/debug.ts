/**
 * Debug mode (user-toggleable in Settings): shows a detailed widget-parameter
 * panel in the widget view and enables per-message pump logging. Persisted per
 * device; changes are broadcast via a window event so already-mounted widget
 * views pick the toggle up live (no reload, no prop-drilling through App).
 */

const DEBUG_KEY = "marcade.debug.v1";
export const DEBUG_CHANGED_EVENT = "marcade:debug-changed";

export function isDebugEnabled(): boolean {
  try {
    return localStorage.getItem(DEBUG_KEY) === "1";
  } catch {
    return false;
  }
}

export function setDebugEnabled(on: boolean): void {
  try {
    if (on) localStorage.setItem(DEBUG_KEY, "1");
    else localStorage.removeItem(DEBUG_KEY);
  } catch {
    /* private mode: toggle just isn't persisted */
  }
  try {
    window.dispatchEvent(new CustomEvent(DEBUG_CHANGED_EVENT, { detail: { on } }));
  } catch {
    /* non-browser context */
  }
}

/** Subscribe to live toggle changes; returns an unsubscribe function. */
export function onDebugChanged(cb: (on: boolean) => void): () => void {
  const handler = () => cb(isDebugEnabled());
  window.addEventListener(DEBUG_CHANGED_EVENT, handler);
  return () => window.removeEventListener(DEBUG_CHANGED_EVENT, handler);
}
