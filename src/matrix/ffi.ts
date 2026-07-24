/**
 * Thin typed facade over the generated rust-sdk WASM bindings (ADR 0004/0005).
 *
 * App code depends on THIS interface, not on the generated layout, so the
 * bindings can be regenerated/retrimmed without churning the app. The concrete
 * implementation is provided by vendor/src/generated once the bindings build
 * (Step 1) completes; see loadFfi().
 *
 * Signatures mirror matrix-sdk-ffi at ref 73449f4 (the `experimental-widgets`
 * surface): makeWidgetDriver / generateWebviewUrl / WidgetDriverHandle.
 */

export interface WidgetSettings {
  widgetId: string;
  initAfterContentLoad: boolean;
  rawUrl: string;
}

export interface ClientProperties {
  clientId: string;
  languageTag?: string;
  theme?: string;
}

/** Opaque handles from the rust driver. */
export interface WidgetDriverHandle {
  /** Push a message (JSON string) from the iframe into the driver. */
  send(msg: string): Promise<void>;
  /** Await the next message (JSON string) from the driver, or undefined at end. */
  recv(): Promise<string | undefined>;
}

export interface WidgetDriver {
  run(room: RoomInterface, capabilities: WidgetCapabilitiesProvider): Promise<void>;
}

export interface WidgetCapabilitiesProvider {
  acquireCapabilities(capabilities: unknown): unknown;
}

/** Opaque room handle from the rust-sdk. */
export type RoomInterface = unknown;

export interface Ffi {
  makeWidgetDriver(settings: WidgetSettings): {
    driver: WidgetDriver;
    handle: WidgetDriverHandle;
  };
  generateWebviewUrl(
    settings: WidgetSettings,
    room: RoomInterface,
    props: ClientProperties,
  ): Promise<string>;
}

/**
 * Load the generated bindings. Kept async + injectable so tests can supply a
 * fake and the app can lazy-load the wasm chunk. Until Step 1's bindings exist,
 * this throws with a clear message rather than importing a missing module.
 */
export async function loadFfi(): Promise<Ffi> {
  try {
    // Path alias `@bindings` → vendor/src/generated (wired in vite/tsconfig once built).
    // A variable specifier keeps tsc from statically resolving a module that does
    // not exist until Step 1's bindings build has run.
    const spec = "@bindings/matrix_sdk_ffi";
    const mod = (await import(/* @vite-ignore */ spec)) as unknown as Ffi;
    return mod;
  } catch (e) {
    throw new Error(
      "rust-sdk WASM bindings not built yet — run `yarn --cwd vendor bindings` (Step 1). " +
        `Underlying: ${String(e)}`,
    );
  }
}
