import { describe, expect, it } from "vitest";
import {
  allCapabilityKeys,
  capabilityKey,
  filterCapabilities,
  listRequestedCapabilities,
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
