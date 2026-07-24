/**
 * Ambient declaration for the `@bindings` alias (→ vendor/src/index.web.ts,
 * the initialized rust-sdk WASM entry). This lets tsc typecheck the import
 * without parsing the multi-megabyte generated bindings or the Vite-only
 * `?url` wasm import. The full precise types live in the generated FFI; the
 * app depends on the narrow facade in src/matrix/ffi.ts.
 */
declare module "@bindings" {
  export function uniffiInitAsync(): Promise<void>;
  export function makeWidgetDriver(settings: unknown): {
    driver: unknown;
    handle: unknown;
  };
  export function generateWebviewUrl(
    settings: unknown,
    room: unknown,
    props: unknown,
  ): Promise<string>;
  // Client / QR-login surface (Step 2) is accessed through the same module.
  const _default: unknown;
  export default _default;
}
