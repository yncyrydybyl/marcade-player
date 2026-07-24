/**
 * Capability handling for the widget driver — strict vs probe mode (ADR 0006).
 *
 * In strict mode the user must consent to requested capabilities and only the
 * approved subset is granted. Probe mode (post-M1) grants everything and logs,
 * to expose Widget API weaknesses. This is the single switchable enforcement
 * chokepoint the ADR requires — never scatter capability logic elsewhere.
 *
 * Clean-room from the Widget API spec; NOT aurora's allow-everything stub. ADR 0009.
 */

export type Mode = "strict" | "probe";

/** A consent decision provider — the UI implements this in strict mode. */
export type ConsentPrompt = (
  requested: readonly string[],
) => Promise<readonly string[]>; // returns the approved subset

export interface CapabilityDecision {
  approved: readonly string[];
  denied: readonly string[];
}

/**
 * Resolve which capabilities to grant.
 *
 * - strict: ask the user; grant only the approved subset.
 * - probe:  grant everything requested, unchanged (and the caller logs it).
 */
export async function negotiateCapabilities(
  requested: readonly string[],
  mode: Mode,
  consent: ConsentPrompt,
): Promise<CapabilityDecision> {
  if (mode === "probe") {
    return { approved: [...requested], denied: [] };
  }
  const approvedSet = new Set(await consent(requested));
  const approved = requested.filter((c) => approvedSet.has(c));
  const denied = requested.filter((c) => !approvedSet.has(c));
  return { approved, denied };
}
