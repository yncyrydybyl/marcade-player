/**
 * The build this bundle came from (#27), for Help and bug reports. Anything
 * not built from a clean `main` says so, so a stray deploy is visible.
 */
export interface BuildInfo {
  commit: string;
  branch: string;
  dirty: boolean;
  builtAt: string;
}

export const BUILD: BuildInfo = __BUILD__;

export function buildLabel(b: BuildInfo): string {
  const short = b.commit.slice(0, 7);
  const date = b.builtAt.slice(0, 10);
  const off = b.branch !== "main" || b.dirty;
  const where = off ? ` · ${b.branch}${b.dirty ? ", uncommitted changes" : ""}` : "";
  return `Build ${short}${where} · ${date}`;
}
