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
  run(
    room: RoomInterface,
    capabilities: WidgetCapabilitiesProvider,
    asyncOpts?: { signal: AbortSignal },
  ): Promise<void>;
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

/** The initialized bindings entry: init fn + the FFI surface we use. */
interface BindingsEntry extends Ffi {
  uniffiInitAsync(): Promise<void>;
}

let initialized = false;

/**
 * Load + initialize the generated bindings (loads the wasm, initializes each
 * crate exactly once), then return the FFI surface. Kept async with a variable
 * specifier so tsc does not statically resolve the alias and vitest/node never
 * pull the wasm; the app and Playwright load it for real.
 */
export async function loadFfi(): Promise<Ffi> {
  try {
    // Static specifier so Vite resolves the `@bindings` alias and bundles the
    // wasm as a lazy chunk; the ambient module in src/bindings.d.ts satisfies tsc.
    const mod = (await import("@bindings")) as unknown as BindingsEntry;
    if (!initialized) {
      await mod.uniffiInitAsync();
      initialized = true;
    }
    return mod;
  } catch (e) {
    throw new Error(
      "rust-sdk WASM bindings failed to load — build them with `yarn --cwd vendor bindings` (Step 1). " +
        `Underlying: ${String(e)}`,
    );
  }
}
