import { describe, expect, it } from "vitest";
import {
  allCapabilityKeys,
  capabilityKey,
  capabilityKeyOfString,
  capsFromStrings,
  filterCapabilities,
  listRequestedCapabilities,
  mergeCaps,
  parseCapabilityString,
  type WidgetCaps,
} from "./capabilities";
import { isTrustedOrigin, widgetOrigin } from "./origin";

// A representative structured request mirroring the FFI WidgetCapabilities shape:
// read a state event + a message event, send a state event with a state key, plus
// the send-delayed-event flag. Same event type appears in read and send to prove
// the key is direction-scoped.
const caps: WidgetCaps = {
  read: [
    { tag: "StateWithType", inner: { eventType: "net.nordeck.poll" } },
    { tag: "MessageLikeWithType", inner: { eventType: "m.room.message" } },
  ],
  send: [
    { tag: "StateWithTypeAndStateKey", inner: { eventType: "net.nordeck.poll", stateKey: "@a:x" } },
    { tag: "StateWithType", inner: { eventType: "net.nordeck.poll" } },
  ],
  requiresClient: true,
  sendDelayedEvent: true,
  updateDelayedEvent: false,
};

describe("listRequestedCapabilities", () => {
  it("flattens read/send/flags into labelled, keyed entries", () => {
    const list = listRequestedCapabilities(caps);
    const keys = list.map((r) => r.key);
    expect(keys).toContain("read:state:net.nordeck.poll");
    expect(keys).toContain("read:msg:m.room.message");
    expect(keys).toContain("send:state:net.nordeck.poll#@a:x");
    expect(keys).toContain("send:state:net.nordeck.poll"); // send scoped separately from read
    expect(keys).toContain("flag:requiresClient");
    expect(keys).toContain("flag:sendDelayedEvent");
    expect(keys).not.toContain("flag:updateDelayedEvent"); // false flag omitted
    expect(list.find((r) => r.key === "read:state:net.nordeck.poll")?.label).toMatch(/^Receive /);
    expect(list.find((r) => r.key === "send:state:net.nordeck.poll")?.label).toMatch(/^Send /);
  });

  it("de-duplicates identical requested entries", () => {
    const dup: WidgetCaps = {
      read: [
        { tag: "StateWithType", inner: { eventType: "m.room.name" } },
        { tag: "StateWithType", inner: { eventType: "m.room.name" } },
      ],
    };
    expect(listRequestedCapabilities(dup)).toHaveLength(1);
  });
});

describe("filterCapabilities (strict enforcement chokepoint)", () => {
  it("grants only the approved subset and drops the rest", () => {
    const approved = new Set([
      capabilityKey("read", caps.read![0]), // read state net.nordeck.poll
      capabilityKey("flag", "sendDelayedEvent"),
    ]);
    const out = filterCapabilities(caps, approved);
    expect(out.read).toHaveLength(1);
    expect(out.read![0]).toBe(caps.read![0]); // same instance returned (FFI can lower it)
    expect(out.send).toHaveLength(0);
    expect(out.requiresClient).toBe(false); // requested but not approved
    expect(out.sendDelayedEvent).toBe(true); // approved
    expect(out.updateDelayedEvent).toBe(false);
  });

  it("handles the NeoBoard turn/upload flags (MSC3846 + MSC4039 upload)", () => {
    const nb: WidgetCaps = { turnServers: true, uploadFile: true };
    const keys = listRequestedCapabilities(nb).map((r) => r.key);
    expect(keys).toContain("flag:turnServers");
    expect(keys).toContain("flag:uploadFile");
    // denied when not approved
    const denied = filterCapabilities(nb, new Set());
    expect(denied.turnServers).toBe(false);
    expect(denied.uploadFile).toBe(false);
    // granted when approved
    const granted = filterCapabilities(nb, allCapabilityKeys(nb));
    expect(granted.turnServers).toBe(true);
    expect(granted.uploadFile).toBe(true);
  });

  it("empty approved set denies everything (default strict, no consent yet)", () => {
    const out = filterCapabilities(caps, new Set());
    expect(out.read).toHaveLength(0);
    expect(out.send).toHaveLength(0);
    expect(out.requiresClient).toBe(false);
    expect(out.sendDelayedEvent).toBe(false);
  });

  it("approving all keys is a faithful pass-through of read/send/flags", () => {
    const out = filterCapabilities(caps, allCapabilityKeys(caps));
    expect(out.read).toHaveLength(2);
    expect(out.send).toHaveLength(2);
    expect(out.requiresClient).toBe(true);
    expect(out.sendDelayedEvent).toBe(true);
    expect(out.updateDelayedEvent).toBe(false); // never requested → stays off
  });
});

describe("origin validation", () => {
  it("extracts a widget origin", () => {
    expect(widgetOrigin("https://widget.example/#/?a=1")).toBe("https://widget.example");
    expect(widgetOrigin("not a url")).toBeNull();
  });

  it("accepts only the exact expected origin", () => {
    expect(isTrustedOrigin("https://widget.example", "https://widget.example")).toBe(true);
    expect(isTrustedOrigin("https://evil.example", "https://widget.example")).toBe(false);
    expect(isTrustedOrigin("https://widget.example", null)).toBe(false);
  });
});

/**
 * Capability STRINGS (MSC2974 renegotiation). Two contracts matter here:
 *  1. the grammar must match the vendored rust machine's parser
 *     (widget/capabilities.rs) — a spelling it does not recognize is one it will
 *     never enforce, so approving it would be a grant the widget never receives;
 *  2. the filters built from strings must carry the SAME `tag`/`inner` shapes the
 *     FFI uses, because the generated converter writes a filter by switching on
 *     `value.tag` and reading `value.inner.*`.
 */
describe("parseCapabilityString", () => {
  it("builds filters with the FFI's own tag names", () => {
    // These five spellings are the WidgetEventFilter variants in the generated
    // bindings; a rename there must break this test, not the widget at runtime.
    expect(parseCapabilityString("org.matrix.msc2762.send.event:m.reaction")).toEqual({
      kind: "send",
      filter: { tag: "MessageLikeWithType", inner: { eventType: "m.reaction" } },
    });
    expect(
      parseCapabilityString("org.matrix.msc2762.receive.event:m.room.message#m.text"),
    ).toEqual({
      kind: "read",
      filter: { tag: "RoomMessageWithMsgtype", inner: { msgtype: "m.text" } },
    });
    expect(parseCapabilityString("org.matrix.msc2762.receive.state_event:m.room.name")).toEqual({
      kind: "read",
      filter: { tag: "StateWithType", inner: { eventType: "m.room.name" } },
    });
    expect(
      parseCapabilityString("org.matrix.msc2762.send.state_event:m.room.member#@a:x"),
    ).toEqual({
      kind: "send",
      filter: { tag: "StateWithTypeAndStateKey", inner: { eventType: "m.room.member", stateKey: "@a:x" } },
    });
    expect(parseCapabilityString("org.matrix.msc3819.send.to_device:net.nordeck.cursor")).toEqual({
      kind: "send",
      filter: { tag: "ToDevice", inner: { eventType: "net.nordeck.cursor" } },
    });
  });

  it("splits on the first colon and the first hash, like rust does", () => {
    // A state key may itself contain ':' (a user id) — only the FIRST ':'
    // separates the capability name from its filter.
    expect(capabilityKeyOfString("org.matrix.msc2762.send.state_event:m.room.member#@a:x")).toBe(
      "send:state:m.room.member#@a:x",
    );
  });

  it("maps every flag spelling the machine knows", () => {
    const flags: Record<string, string> = {
      "io.element.requires_client": "flag:requiresClient",
      "org.matrix.msc4157.send.delayed_event": "flag:sendDelayedEvent",
      "org.matrix.msc4157.update_delayed_event": "flag:updateDelayedEvent",
      "org.matrix.msc4039.download_file": "flag:downloadFiles",
      "org.matrix.msc4039.upload_file": "flag:uploadFile",
      "town.robin.msc3846.turn_servers": "flag:turnServers",
    };
    for (const [raw, key] of Object.entries(flags)) expect(capabilityKeyOfString(raw)).toBe(key);
  });

  it("rejects what the machine would call an unknown capability", () => {
    // The stable `m.*` aliases are NOT what this machine parses; treating them
    // as known would hand out an approval it never enforces.
    expect(parseCapabilityString("m.send.event:m.reaction")).toBeNull();
    expect(parseCapabilityString("org.matrix.msc2762.send.event")).toBeNull(); // no filter
    expect(parseCapabilityString("")).toBeNull();
    expect(capabilityKeyOfString("something.else")).toBeNull();
  });
});

describe("capsFromStrings / mergeCaps", () => {
  const extras = capsFromStrings([
    "org.matrix.msc2762.send.state_event:net.nordeck.whiteboard",
    "org.matrix.msc4039.upload_file",
    "not.a.capability",
  ]);

  it("round-trips strings into approval keys, dropping unknowns", () => {
    expect([...allCapabilityKeys(extras)].sort()).toEqual([
      "flag:uploadFile",
      "send:state:net.nordeck.whiteboard",
    ]);
  });

  it("unions with the widget's own request without duplicating", () => {
    const asked: WidgetCaps = {
      send: [
        { tag: "StateWithType", inner: { eventType: "net.nordeck.whiteboard" } },
        { tag: "MessageLikeWithType", inner: { eventType: "m.reaction" } },
      ],
      read: [],
      downloadFiles: true,
    };
    const merged = mergeCaps(asked, extras);
    expect(merged.send).toHaveLength(2); // the whiteboard filter is not repeated
    expect(allCapabilityKeys(merged)).toEqual(
      new Set([
        "send:state:net.nordeck.whiteboard",
        "send:msg:m.reaction",
        "flag:downloadFiles",
        "flag:uploadFile",
      ]),
    );
  });

  it("keeps the approved set as the only gate on a merged request", () => {
    const merged = mergeCaps({ read: [], send: [] }, extras);
    const granted = filterCapabilities(merged, new Set(["send:state:net.nordeck.whiteboard"]));
    expect(granted.send).toHaveLength(1);
    expect(granted.uploadFile).toBe(false); // approved set wins over the extra
  });
});

describe("pump-vouched capabilities", () => {
  it("lists only the strings the pump vouches for, once each", async () => {
    const { listPumpCapabilities } = await import("./capabilities");
    const out = listPumpCapabilities([
      "org.matrix.msc4407.send.sticky_event",
      "org.matrix.msc4407.send.sticky_event",
      "org.matrix.msc4407.receive.sticky_event",
      "org.matrix.msc2762.timeline:!room:example.org",
      "org.matrix.msc2762.timeline:*",
      "toString",
    ]);
    expect(out.map((c) => c.key)).toEqual([
      "pump:org.matrix.msc4407.send.sticky_event",
      "pump:org.matrix.msc4407.receive.sticky_event",
      "pump:org.matrix.msc2762.timeline:*",
    ]);
    expect(out[0]!.label).toMatch(/ordinary events/);
  });
});
