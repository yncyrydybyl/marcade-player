/**
 * Capability handling for the widget driver — strict vs probe mode (ADR 0006).
 *
 * This is the single switchable enforcement chokepoint the ADR requires — never
 * scatter capability logic elsewhere. In strict mode only the user-approved
 * subset of the widget's requested capabilities is granted; probe mode (post-M1)
 * grants everything and the caller logs it, to expose Widget API weaknesses.
 *
 * The rust-sdk FFI passes a *structured* `WidgetCapabilities` object into the
 * (synchronous) `acquireCapabilities` callback — not a flat list of MSC2762
 * capability strings — and expects the (possibly filtered) same shape back.
 * Because the callback is synchronous (matrix-sdk-ffi `WidgetCapabilitiesProvider`
 * is a sync trait wrapped in `spawn_blocking`), consent cannot be awaited inside
 * it: the UI resolves an approved key-set first (two-pass), then enforcement here
 * is a pure synchronous filter.
 *
 * Clean-room from the Widget API spec + the FFI shapes; NOT aurora's
 * allow-everything stub (ADR 0009).
 */

export type Mode = "strict" | "probe";

/**
 * Structural mirror of the FFI `WidgetEventFilter` tagged union. We read it
 * defensively (by `tag` string) so app code is not coupled to the generated
 * binding classes; the instances passed in ARE those classes and are returned
 * unchanged, so filtering never has to reconstruct them.
 */
export interface EventFilter {
  readonly tag: string;
  readonly inner?: Readonly<Record<string, unknown>>;
}

/** Structural mirror of the FFI `WidgetCapabilities` record. */
export interface WidgetCaps {
  readonly read?: readonly EventFilter[];
  readonly send?: readonly EventFilter[];
  readonly requiresClient?: boolean;
  readonly updateDelayedEvent?: boolean;
  readonly sendDelayedEvent?: boolean;
  /** MSC4039 media download (e.g. avatars, board images). Toolkit widgets like
   * NeoBoard list this in their INITIAL capabilities, so dropping it here wedges
   * them permanently on the "Missing capabilities" screen. */
  readonly downloadFiles?: boolean;
  /** MSC4039 media upload (e.g. pasting an image into the board). NeoBoard lists
   * this in its INITIAL capabilities and hard-gates its board render on it. */
  readonly uploadFile?: boolean;
  /** MSC3846 TURN-server credentials. NeoBoard lists this in its INITIAL
   * capabilities and hard-gates its board render on it (even though serving the
   * credentials is a separate action drawing/persistence never exercises). */
  readonly turnServers?: boolean;
}

/** The boolean-flag capabilities, keyed for the approved-set. */
const FLAGS = [
  "requiresClient",
  "sendDelayedEvent",
  "updateDelayedEvent",
  "downloadFiles",
  "uploadFile",
  "turnServers",
] as const;
type Flag = (typeof FLAGS)[number];

const FLAG_LABELS: Record<Flag, string> = {
  requiresClient: "Run only inside this client (not as a standalone tab)",
  sendDelayedEvent: "Schedule delayed events",
  updateDelayedEvent: "Update or cancel delayed events",
  downloadFiles: "Download files from the room (avatars, images)",
  uploadFile: "Upload files to the room (e.g. board images)",
  turnServers: "Request TURN server credentials (voice/video relay)",
};

/** A single requested capability, ready to show and to key an approval on. */
export interface RequestedCapability {
  /** Stable identity used for approved-set membership (see {@link capabilityKey}). */
  readonly key: string;
  /** Human-readable label for the consent UI. */
  readonly label: string;
  readonly kind: "read" | "send" | "flag";
}

function eventDesc(f: EventFilter): string {
  const i = f.inner ?? {};
  switch (f.tag) {
    case "MessageLikeWithType":
      return `message event \`${String(i.eventType)}\``;
    case "RoomMessageWithMsgtype":
      return `room message (msgtype \`${String(i.msgtype)}\`)`;
    case "StateWithType":
      return `state event \`${String(i.eventType)}\``;
    case "StateWithTypeAndStateKey":
      return `state event \`${String(i.eventType)}\` (key "${String(i.stateKey)}")`;
    case "ToDevice":
      return `to-device message \`${String(i.eventType)}\``;
    default:
      return `${f.tag} ${JSON.stringify(i)}`;
  }
}

function eventFilterKey(f: EventFilter): string {
  const i = f.inner ?? {};
  switch (f.tag) {
    case "MessageLikeWithType":
      return `msg:${String(i.eventType)}`;
    case "RoomMessageWithMsgtype":
      return `msgtype:${String(i.msgtype)}`;
    case "StateWithType":
      return `state:${String(i.eventType)}`;
    case "StateWithTypeAndStateKey":
      return `state:${String(i.eventType)}#${String(i.stateKey)}`;
    case "ToDevice":
      return `todevice:${String(i.eventType)}`;
    default:
      return `${f.tag}:${JSON.stringify(i)}`;
  }
}

/** Stable key for an approval decision, scoped by direction (read vs send). */
export function capabilityKey(kind: "read" | "send", filter: EventFilter): string;
export function capabilityKey(kind: "flag", flag: Flag): string;
export function capabilityKey(
  kind: "read" | "send" | "flag",
  arg: EventFilter | Flag,
): string {
  if (kind === "flag") return `flag:${arg as Flag}`;
  return `${kind}:${eventFilterKey(arg as EventFilter)}`;
}

/** Flatten a requested `WidgetCaps` into a de-duplicated, displayable list. */
export function listRequestedCapabilities(caps: WidgetCaps): RequestedCapability[] {
  const out: RequestedCapability[] = [];
  const seen = new Set<string>();
  const push = (key: string, label: string, kind: RequestedCapability["kind"]) => {
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ key, label, kind });
  };
  for (const f of caps.read ?? []) push(capabilityKey("read", f), `Receive ${eventDesc(f)}`, "read");
  for (const f of caps.send ?? []) push(capabilityKey("send", f), `Send ${eventDesc(f)}`, "send");
  for (const flag of FLAGS) {
    if (caps[flag]) push(capabilityKey("flag", flag), FLAG_LABELS[flag], "flag");
  }
  return out;
}

/** Every requested key (i.e. the "approve everything" set) — for probe/interim. */
export function allCapabilityKeys(caps: WidgetCaps): Set<string> {
  return new Set(listRequestedCapabilities(caps).map((r) => r.key));
}

/**
 * Capabilities the vendored 0.18 machine does not know and silently DROPS from
 * the widget's request (it parses only the shapes above), which the pump vouches
 * for itself (driver.ts adds them back to `notify_capabilities` once approved).
 * Current NeoBoard lists all three in its INITIAL capabilities and stops on
 * "Missing capabilities" without them (#5). Sticky events (MSC4407) go out as
 * ordinary events until the SDK learns them — the label says so. BarCamp's
 * toolkit registration requires `timeline:*` and `navigate` the same way (#2);
 * the machine still serves only the open room, and the pump answers navigate.
 * Element Call asks for `m.always_on_screen` and calls `set_always_on_screen`
 * on join; the machine rejects that action as an unknown variant, an uncaught
 * error in the widget (#2). Open widgets already keep running behind the
 * overview, so the pump just says yes.
 */
export const PUMP_CAPABILITIES: Readonly<Record<string, string>> = {
  "org.matrix.msc4515.rtc_transports": "Discover your homeserver's call servers (MatrixRTC)",
  "org.matrix.msc4407.send.sticky_event": "Send sticky events (sent as ordinary events by this Player)",
  "org.matrix.msc4407.receive.sticky_event": "Receive sticky events",
  "org.matrix.msc2762.timeline:*": "Read other rooms' timelines (this Player only gives it the open room)",
  "org.matrix.msc2931.navigate": "Open matrix.to links in a new tab",
  "m.always_on_screen": "Keep running while you browse other sections",
};

export const NAVIGATE_CAPABILITY = "org.matrix.msc2931.navigate";
export const ALWAYS_ON_SCREEN_CAPABILITY = "m.always_on_screen";

export function pumpCapabilityKey(raw: string): string {
  return `pump:${raw}`;
}

/** The pump-vouched entries of a widget's raw capability request, for consent. */
export function listPumpCapabilities(raw: readonly string[]): RequestedCapability[] {
  return [...new Set(raw)]
    .filter((c) => Object.hasOwn(PUMP_CAPABILITIES, c))
    .map((c) => ({ key: pumpCapabilityKey(c), label: PUMP_CAPABILITIES[c]!, kind: "flag" as const }));
}

/**
 * Capabilities granted WITHOUT asking the user. Only entries that give a widget
 * no access to room data or account actions belong here. `requiresClient` is a
 * pure embedding flag ("I want to run inside a client, not a standalone tab") —
 * prompting for it is noise, and worse: widgets that request ONLY this flag
 * (e.g. Hookshot's config UI) would hang in their own short handshake timeout
 * while the consent dialog waits for a human (Hookshot allows 5s for `ready`).
 */
export const AUTO_APPROVED_KEYS: ReadonlySet<string> = new Set([
  capabilityKey("flag", "requiresClient"),
]);

/**
 * Enforcement chokepoint: return a `WidgetCaps` containing only the entries the
 * user approved. Pure and synchronous — safe to call from the FFI's sync
 * `acquireCapabilities` callback. Read/send filters that survive are the SAME
 * instances that came in, so the FFI can lower them unchanged.
 */
export function filterCapabilities(
  caps: WidgetCaps,
  approved: ReadonlySet<string>,
): WidgetCaps {
  return {
    read: (caps.read ?? []).filter((f) => approved.has(capabilityKey("read", f))),
    send: (caps.send ?? []).filter((f) => approved.has(capabilityKey("send", f))),
    requiresClient: !!caps.requiresClient && approved.has(capabilityKey("flag", "requiresClient")),
    updateDelayedEvent:
      !!caps.updateDelayedEvent && approved.has(capabilityKey("flag", "updateDelayedEvent")),
    sendDelayedEvent:
      !!caps.sendDelayedEvent && approved.has(capabilityKey("flag", "sendDelayedEvent")),
    downloadFiles:
      !!caps.downloadFiles && approved.has(capabilityKey("flag", "downloadFiles")),
    uploadFile: !!caps.uploadFile && approved.has(capabilityKey("flag", "uploadFile")),
    turnServers: !!caps.turnServers && approved.has(capabilityKey("flag", "turnServers")),
  };
}

/**
 * MSC2762/3819/4039/4157 capability STRINGS, spelled exactly as the vendored rust
 * machine parses them (widget/capabilities.rs). Runtime renegotiation (MSC2974)
 * is the one place where capabilities reach us as strings instead of as the
 * structured `WidgetCaps` the FFI hands to `acquireCapabilities`, so this table
 * has to agree with rust character for character — a spelling the machine does
 * not recognize is a capability it will never enforce, and approving it here
 * would be a grant the user sees but the widget never gets.
 */
const CAP_READ_EVENT = "org.matrix.msc2762.receive.event";
const CAP_SEND_EVENT = "org.matrix.msc2762.send.event";
const CAP_READ_STATE = "org.matrix.msc2762.receive.state_event";
const CAP_SEND_STATE = "org.matrix.msc2762.send.state_event";
const CAP_READ_TODEVICE = "org.matrix.msc3819.receive.to_device";
const CAP_SEND_TODEVICE = "org.matrix.msc3819.send.to_device";

/** Flag capabilities, keyed by their wire string (rust: the `==` arms). */
const FLAG_BY_STRING: Readonly<Record<string, Flag>> = {
  "io.element.requires_client": "requiresClient",
  "org.matrix.msc4157.send.delayed_event": "sendDelayedEvent",
  "org.matrix.msc4157.update_delayed_event": "updateDelayedEvent",
  "org.matrix.msc4039.download_file": "downloadFiles",
  "org.matrix.msc4039.upload_file": "uploadFile",
  "town.robin.msc3846.turn_servers": "turnServers",
};

/** One parsed capability string. */
export type ParsedCapability =
  | { readonly kind: "read" | "send"; readonly filter: EventFilter }
  | { readonly kind: "flag"; readonly flag: Flag };

const MSGTYPE_PREFIX = "m.room.message#";

/** rust: parse_message_event_filter */
function messageFilter(arg: string): EventFilter {
  return arg.startsWith(MSGTYPE_PREFIX)
    ? { tag: "RoomMessageWithMsgtype", inner: { msgtype: arg.slice(MSGTYPE_PREFIX.length) } }
    : { tag: "MessageLikeWithType", inner: { eventType: arg } };
}

/** rust: parse_state_event_filter (splits on the FIRST `#`). */
function stateFilter(arg: string): EventFilter {
  const hash = arg.indexOf("#");
  return hash < 0
    ? { tag: "StateWithType", inner: { eventType: arg } }
    : {
        tag: "StateWithTypeAndStateKey",
        inner: { eventType: arg.slice(0, hash), stateKey: arg.slice(hash + 1) },
      };
}

/**
 * Parse one capability string into the same shape the FFI would have handed us.
 * Returns null for anything the rust machine logs as `Unknown capability` — we
 * must mirror that, never invent an approval the enforcer will not honor.
 *
 * The filters built here are PLAIN objects, not instances of the generated
 * `WidgetEventFilter` classes. That is safe deliberately: the generated FFI
 * converter writes a filter by switching on `value.tag` and reading
 * `value.inner.*` (vendor/src/generated: FfiConverterTypeWidgetEventFilter.write)
 * and never checks class identity — and the rest of this module has always
 * treated filters structurally (see the EventFilter doc comment).
 */
export function parseCapabilityString(raw: string): ParsedCapability | null {
  const flag = FLAG_BY_STRING[raw];
  if (flag) return { kind: "flag", flag };
  // rust: split_once(':') — the FIRST colon separates name from filter.
  const colon = raw.indexOf(":");
  if (colon < 0) return null;
  const name = raw.slice(0, colon);
  const arg = raw.slice(colon + 1);
  switch (name) {
    case CAP_READ_EVENT:
      return { kind: "read", filter: messageFilter(arg) };
    case CAP_SEND_EVENT:
      return { kind: "send", filter: messageFilter(arg) };
    case CAP_READ_STATE:
      return { kind: "read", filter: stateFilter(arg) };
    case CAP_SEND_STATE:
      return { kind: "send", filter: stateFilter(arg) };
    case CAP_READ_TODEVICE:
      return { kind: "read", filter: { tag: "ToDevice", inner: { eventType: arg } } };
    case CAP_SEND_TODEVICE:
      return { kind: "send", filter: { tag: "ToDevice", inner: { eventType: arg } } };
    default:
      return null;
  }
}

/** The approval key a capability string maps to, or null if unrecognized. */
export function capabilityKeyOfString(raw: string): string | null {
  const p = parseCapabilityString(raw);
  if (!p) return null;
  return p.kind === "flag" ? capabilityKey("flag", p.flag) : capabilityKey(p.kind, p.filter);
}

/** Build a `WidgetCaps` from capability strings, ignoring unrecognized ones. */
export function capsFromStrings(raw: readonly string[]): WidgetCaps {
  const read: EventFilter[] = [];
  const send: EventFilter[] = [];
  const flags: { -readonly [K in Flag]?: boolean } = {};
  for (const s of raw) {
    const p = parseCapabilityString(s);
    if (!p) continue;
    if (p.kind === "flag") flags[p.flag] = true;
    else (p.kind === "read" ? read : send).push(p.filter);
  }
  return { read, send, ...flags };
}

/**
 * Union of two capability requests, de-duplicated by approval key. Used to fold
 * runtime-granted extras into what the widget asks for at handshake time: a
 * reloaded widget re-states only its INITIAL capabilities, so without this the
 * machine would never be told about a capability the user approved mid-session.
 */
export function mergeCaps(a: WidgetCaps, b: WidgetCaps): WidgetCaps {
  const union = (kind: "read" | "send") => {
    const out: EventFilter[] = [...(a[kind] ?? [])];
    const seen = new Set(out.map((f) => capabilityKey(kind, f)));
    for (const f of b[kind] ?? []) {
      const k = capabilityKey(kind, f);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(f);
    }
    return out;
  };
  const merged: WidgetCaps = { read: union("read"), send: union("send") };
  const flags: { -readonly [K in Flag]?: boolean } = {};
  for (const flag of FLAGS) if (a[flag] || b[flag]) flags[flag] = true;
  return { ...merged, ...flags };
}
