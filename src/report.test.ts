import { describe, expect, it } from "vitest";
import { scrub } from "./report";

describe("scrub", () => {
  it("removes room ids, user ids and tokens", () => {
    const s = scrub(
      "room !PAS85n9J8f0R8Pl7e7jiwlvOvciZpSmuMiLVlYJwiLU not synced; @guest_dyost4kl:marcade.app in !abc:example.org https://x/y?access_token=syt_secret&a=1",
    );
    expect(s).toBe("room !<room> not synced; @<user> in !<room> https://x/y?access_token=<redacted>&a=1");
  });
});
