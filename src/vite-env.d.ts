/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Set to "1" for E2E test builds — enables the TEST-ONLY #restore login path. */
  readonly VITE_E2E?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv & { readonly DEV: boolean };
}
